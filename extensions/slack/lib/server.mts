// HTTP listener and approved-extension store loader for Slack interactive button callbacks routed through `cedarloom answer`.
import { closeSync, constants as fsConstants, fstatSync, openSync, readSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import {
  deliverVerifiedAction,
  postSlackResponseUrl,
  type CliRunner,
  type ResponseUrlPayload,
  type ResponseUrlPoster,
} from './bridge.mts';
import {
  isObject,
  own,
  parseSettings,
  ReplayCache,
  verifyInteractionRequest,
  type SlackSettings,
} from './verify.mts';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_STORE_JSON_BYTES = 1024 * 1024;
const BODY_READ_TIMEOUT_MS = 5_000;
const MAX_CONCURRENT_CALLBACKS = 16;
const FULL_SHA = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;

type BodyRead = { ok: true; body: Buffer } | { ok: false; reason: 'too-large' | 'aborted' | 'timeout' };

function readBody(req: IncomingMessage): Promise<BodyRead> {
  return new Promise((resolveBody) => {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      resolveBody({ ok: false, reason: 'too-large' });
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    const finish = (result: BodyRead) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveBody(result);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, reason: 'timeout' });
      req.destroy();
    }, BODY_READ_TIMEOUT_MS);
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        finish({ ok: false, reason: 'too-large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => finish({ ok: true, body: Buffer.concat(chunks) }));
    req.on('aborted', () => finish({ ok: false, reason: 'aborted' }));
    req.on('close', () => finish({ ok: false, reason: 'aborted' }));
    req.on('error', () => finish({ ok: false, reason: 'aborted' }));
  });
}

function sendResponse(res: ServerResponse, status: number, body?: unknown, close = false): void {
  if (res.headersSent || res.destroyed) return;
  if (body === undefined) {
    res.writeHead(status, { 'content-length': 0, 'cache-control': 'no-store', ...(close ? { connection: 'close' } : {}) });
    res.end();
    return;
  }
  const bytes = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': bytes.length,
    'cache-control': 'no-store',
    ...(close ? { connection: 'close' } : {}),
  });
  res.end(bytes);
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const val = req.headers[name];
  return typeof val === 'string' ? val : undefined;
}

function isFormUrlEncoded(contentType: string | undefined): boolean {
  if (!contentType) return false;
  return contentType.split(';', 1)[0]?.trim().toLowerCase() === 'application/x-www-form-urlencoded';
}

/** Reads a regular, non-symlink JSON file up to 1 MiB without blocking on FIFOs. */
function readRegularJson(path: string): unknown {
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);
  const fd = openSync(path, flags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error('not a regular file');
    if (stat.size > MAX_STORE_JSON_BYTES) throw new Error('file exceeds size limit');
    const chunks: Buffer[] = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(8192);
    while (true) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      if (total > MAX_STORE_JSON_BYTES) throw new Error('file exceeds size limit');
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

export function createSlackServer(opts: {
  settings: SlackSettings;
  signingSecret: string;
  runCli: CliRunner;
  postResponseUrl?: ResponseUrlPoster;
  now?: () => number;
  audit?: (line: string) => void;
}): Server {
  const replay = new ReplayCache();
  const inFlight = new Set<string>();
  const now = opts.now ?? Date.now;
  const respond = opts.postResponseUrl ?? postSlackResponseUrl;
  const audit = opts.audit ?? ((line) => { process.stderr.write(`${line}\n`); });
  let activeCallbacks = 0;

  const sendCallback = async (url: string, payload: ResponseUrlPayload, tag: string): Promise<void> => {
    if (activeCallbacks >= MAX_CONCURRENT_CALLBACKS) {
      audit(`slack-callback tag=${tag} ok=false code=saturated`);
      return;
    }
    activeCallbacks += 1;
    try {
      await respond(url, payload);
    } catch {
      audit(`slack-callback tag=${tag} ok=false code=delivery-failed`);
    } finally {
      activeCallbacks -= 1;
    }
  };

  const server = createServer((req, res) => {
    void (async () => {
      if (req.method !== 'POST' || req.url !== '/slack/interactions') {
        sendResponse(res, 404, { error: 'not found' });
        return;
      }
      if (!isFormUrlEncoded(headerValue(req, 'content-type'))) {
        sendResponse(res, 415, { error: 'expected application/x-www-form-urlencoded' });
        return;
      }
      const read = await readBody(req);
      if (!read.ok) {
        if (read.reason === 'too-large') sendResponse(res, 413, { error: 'payload too large' }, true);
        else if (read.reason === 'timeout') sendResponse(res, 408, { error: 'request body timeout' }, true);
        return;
      }
      const verified = verifyInteractionRequest({
        rawBody: read.body,
        timestamp: headerValue(req, 'x-slack-request-timestamp'),
        signature: headerValue(req, 'x-slack-signature'),
        signingSecret: opts.signingSecret,
        settings: opts.settings,
        replay,
        nowMs: now(),
      });
      if (!verified.ok) {
        if (verified.status === 401 || verified.status === 400 || verified.status === 503) {
          sendResponse(res, verified.status, { error: verified.message });
          return;
        }
        // Authorized-signature 403 refusal: acknowledge within Slack's 3s window and send bounded ephemeral feedback.
        sendResponse(res, 200);
        if (verified.responseUrl) {
          await sendCallback(
            verified.responseUrl,
            {
              response_type: 'ephemeral',
              replace_original: false,
              unfurl_links: false,
              unfurl_media: false,
              text: verified.message,
            },
            verified.code,
          );
        }
        return;
      }

      // Acknowledge immediately within Slack's 3-second deadline, then run `cedarloom answer` and post result to response_url.
      sendResponse(res, 200);
      const outcome = await deliverVerifiedAction({
        action: verified.action,
        runCli: opts.runCli,
        inFlight,
        liveSecrets: [opts.signingSecret],
        audit,
      });
      if (verified.action.responseUrl) {
        await sendCallback(
          verified.action.responseUrl,
          {
            response_type: outcome.ok ? 'in_channel' : 'ephemeral',
            replace_original: outcome.ok,
            unfurl_links: false,
            unfurl_media: false,
            text: outcome.ok ? (outcome.summary ?? 'Answer posted.') : (outcome.reason ?? 'Could not post answer.'),
          },
          outcome.ok ? 'answered' : 'refused',
        );
      }
    })().catch(() => {
      if (!res.destroyed) sendResponse(res, 500, { error: 'internal error' }, true);
    });
  });

  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 64;
  server.maxConnections = 64;
  return server;
}

/** Resolves CedarLoom's extension store directory following XDG (ignoring relative XDG_STATE_HOME). */
export function extensionStoreDir(env: NodeJS.ProcessEnv): string {
  const xdg = env['XDG_STATE_HOME'];
  const stateHome = xdg && isAbsolute(xdg) ? xdg : join(env['HOME'] || homedir(), '.local', 'state');
  return join(stateHome, 'cedarloom', 'extensions');
}

/** Verifies the `slack` approval record in `extensions.json` before loading its settings from `settings.json`. */
export function loadApprovedSettings(env: NodeJS.ProcessEnv): SlackSettings {
  const store = extensionStoreDir(env);
  let recordsRaw: unknown;
  try {
    recordsRaw = readRegularJson(join(store, 'extensions.json'));
  } catch {
    throw new Error('Slack extension is not installed or extensions.json cannot be read.');
  }
  const rec = isObject(recordsRaw) ? own(recordsRaw, 'slack') : undefined;
  if (!isObject(rec)) throw new Error('Slack extension is not installed in the CedarLoom extension store.');
  const commit = own(rec, 'commit');
  const approvedCommit = own(rec, 'approvedCommit');
  if (own(rec, 'approved') !== true || typeof commit !== 'string' || !FULL_SHA.test(commit) || approvedCommit !== commit) {
    throw new Error('Slack extension is not approved at its pinned commit; run cedarloom ext approve slack first.');
  }
  let settingsRaw: unknown;
  try {
    settingsRaw = readRegularJson(join(store, 'settings.json'));
  } catch {
    throw new Error('Slack extension settings cannot be read; configure channel, owner-slack-user-id, and team-id in settings.json.');
  }
  const parsed = parseSettings(isObject(settingsRaw) ? own(settingsRaw, 'slack') : undefined);
  if (typeof parsed === 'string') throw new Error(parsed);
  return parsed;
}
