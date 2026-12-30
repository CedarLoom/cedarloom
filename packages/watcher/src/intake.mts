// The intake (docs/watcher/intake.md): a process of its own beside the watcher, which its supervisor runs while the user config names a sender of
// alerts (hooks) or a chat service (chat), whose messages it follows (chat.mts). For the senders it listens on 127.0.0.1 alone, checks each
// delivery's sender, stores the title and link of one that passes, answers and wakes the watcher, whose poll files the ticket
// (intake-tickets.mts). It calls no host itself and no model. No answer and no log line holds a secret, a body or a header.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { join } from 'node:path';
import type { HookCheck, HookSource } from '@cedarloom/config/config';
import { workerTools } from '@cedarloom/providers/session/registry';
import type { LogLevel } from '@cedarloom/shared/log';
import { redactShapes } from '@cedarloom/shared/redact';
import { Webhook, WebhookVerificationError } from 'standardwebhooks';
import { followChats, pruneChats } from './chat.mts';
import { wakeNow } from './commands/wake.mts';
import { type Config, DIR, loader, log, logAt, message, writeJson } from './common.mts';

export const INTAKE = join(DIR, 'intake');
export const LOCALHOST = '127.0.0.1';
const MAX_BODY = 1 << 20;
// The deliveries of one sender that pass its check in a minute, and those of it that wait for their ticket.
const PER_MINUTE = 30, MAX_WAITING = 200;
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
// How long the same delivery is refused as a repeat. A token signs no body, so a script may send the same alert again after a while.
const REPEAT = 30 * DAY, TOKEN_REPEAT = 5 * MINUTE;
const MIN_SECRET = 16;
const TITLE_LENGTH = 200, LINK_LENGTH = 2000;

// A stored delivery: alert, a hash of what tells its alert from another; filing, set before its ticket is filed.
export type Delivery = { at: string; title: string; link: string | null; alert: string; filing?: true };
// A delivery that waits for its ticket is a file <sender>.<hash of its id>.json in waiting; its mark in done, an empty file, stays to refuse repeats.
const waitingIn = (dir: string) => join(dir, 'waiting');
const doneIn = (dir: string) => join(dir, 'done');
const STORED = /^([a-z0-9-]+)\.([0-9a-f]{64})\.json$/;
const names = (folder: string) => { try { return readdirSync(folder); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; } };
export type Stored = { file: string; sender: string; id: string; mark: string; done: string };
export const waiting = (dir: string): Stored[] => names(waitingIn(dir)).flatMap((name) => {
  const [, sender, id] = STORED.exec(name) ?? [], mark = `${sender}.${id}`;
  return sender && id ? [{ file: join(waitingIn(dir), name), sender, id, mark, done: join(doneIn(dir), mark) }] : [];
});
export const doneMarks = (dir: string) => new Set(names(doneIn(dir)));

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
const one = (headers: IncomingHttpHeaders, name: string) => [headers[name.toLowerCase()] ?? []].flat().join(',');

// Why a delivery is refused: status is the answer's, why the text of the answer and the log.
class Refusal extends Error {
  readonly status: number;
  constructor(status: number, why: string) { super(why); this.status = status; }
}
export type Verify = (headers: IncomingHttpHeaders, body: Buffer) => string;
// The check of a sender with its secret: gives what tells a delivery from another, or throws a Refusal.
export function verifier(check: HookCheck, secret: string): Verify {
  if (secret.length < MIN_SECRET) throw new Error(`it has fewer than ${MIN_SECRET} characters`);
  if ('standard' in check) {
    let webhook: Webhook;
    // Not the error's text, which may quote the secret.
    try { webhook = new Webhook(secret); } catch { throw new Error('it is no Standard Webhooks secret, which is whsec_ and Base64'); }
    return (headers, body) => {
      const signed = Object.fromEntries(['webhook-id', 'webhook-timestamp', 'webhook-signature'].map((name) => [name, one(headers, name)]));
      // Its own check holds the time to 5 minutes around now.
      try { webhook.verify(body, signed, { jsonParse: false }); } catch (e) { throw new Refusal(401, e instanceof WebhookVerificationError ? e.message : 'the signature could not be checked'); }
      return signed['webhook-id']!;
    };
  }
  if ('hmac' in check) return (headers, body) => {
    const digest = createHmac('sha256', secret).update(body).digest();
    // One signature or, while the sender changes its secret, several, each bare or after a name, as v1=<hex>.
    const given = one(headers, check.hmac).split(',').map((s) => /^(?:[\w-]+=)?([0-9a-f]{64})$/i.exec(s.trim())?.[1]);
    if (!given.some((hex) => hex !== undefined && same(Buffer.from(hex, 'hex'), digest))) throw new Refusal(401, 'no matching signature');
    return sha256(body);
  };
  // Their hashes, as the time a comparison takes would tell the length.
  const hash = (text: string) => createHash('sha256').update(text).digest();
  return (headers, body) => {
    if (!same(hash(one(headers, check.token).replace(/^Bearer +/i, '')), hash(secret))) throw new Refusal(401, 'no matching token');
    return sha256(body);
  };
}

const at = (body: unknown, field: string) => field.split('.').reduce<unknown>((v, key) => (typeof v === 'object' && v !== null && Object.hasOwn(v, key) ? (v as Record<string, unknown>)[key] : undefined), body);
const textAt = (body: unknown, field: string | undefined) => {
  const value = field === undefined ? undefined : at(body, field);
  return typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim() : '';
};
// What the ticket takes from a delivery's body: the title and the link where the sender's config says they stand, and nothing else.
export function alertOf(sender: string, source: Pick<HookSource, 'title' | 'link' | 'alert'>, body: Buffer): Pick<Delivery, 'title' | 'link' | 'alert'> {
  let doc: unknown;
  try { doc = JSON.parse(body.toString('utf8')); } catch { throw new Refusal(400, 'the body is no JSON'); }
  const title = Array.from(redactShapes(textAt(doc, source.title))).slice(0, TITLE_LENGTH).join('');
  if (!title) throw new Refusal(422, `no text at the title's field ${source.title}`);
  const given = textAt(doc, source.link), url = given.length <= LINK_LENGTH && URL.canParse(given) ? new URL(given) : null;
  const link = url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  return { title, link, alert: sha256(`${sender}\n${textAt(doc, source.alert) || (link ?? title)}`) };
}

type Options = { sources: Record<string, HookSource>; verify: (sender: string) => Verify; dir: string; wake: () => void; warn: (line: string) => void; now?: () => number };
// The server, not yet listening: POST /hooks/<sender> alone, with no query, so no token gets into an address.
export function intakeServer({ sources, verify, dir, wake, warn, now = Date.now }: Options): Server {
  for (const folder of [waitingIn(dir), doneIn(dir)]) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const passed = new Map<string, number[]>();
  const take = (sender: string, source: HookSource, headers: IncomingHttpHeaders, body: Buffer) => {
    let check: Verify;
    try { check = verify(sender); } catch (e) { warn(`${sender}: its secret was not read: ${message(e)}`); throw new Refusal(503, 'not ready'); }
    const id = sha256(check(headers, body)), time = now();
    const recent = (passed.get(sender) ?? []).filter((t) => time - t < MINUTE);
    passed.set(sender, recent);
    if (recent.length >= PER_MINUTE) throw new Refusal(429, `more than ${PER_MINUTE} deliveries in a minute`);
    recent.push(time);
    const file = join(waitingIn(dir), `${sender}.${id}.json`), done = join(doneIn(dir), `${sender}.${id}`);
    const doneAt = statSync(done, { throwIfNoEntry: false })?.mtimeMs;
    const kept = 'token' in source ? TOKEN_REPEAT : REPEAT;
    if (existsSync(file) || (doneAt !== undefined && time - doneAt < kept)) throw new Refusal(409, 'this delivery came before');
    if (waiting(dir).filter((w) => w.sender === sender).length >= MAX_WAITING) throw new Refusal(429, `${MAX_WAITING} deliveries wait for their tickets`);
    const delivery: Delivery = { at: new Date(time).toISOString(), ...alertOf(sender, source, body) };
    // Before the delivery is stored, as the watcher takes one with a mark as filed.
    rmSync(done, { force: true });
    writeJson(file, delivery);
  };
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000, connectionsCheckingInterval: 5_000 }, (req, res) => {
    let over = false;
    const answer = (status: number, text: string) => {
      if (over) return;
      over = true;
      res.writeHead(status, { 'content-type': 'text/plain', connection: 'close', ...(status === 429 ? { 'retry-after': '60' } : {}) }).end(`${text}\n`);
    };
    const sender = /^\/hooks\/([a-z0-9-]+)$/.exec(req.url ?? '')?.[1] ?? '', source = Object.hasOwn(sources, sender) ? sources[sender] : undefined;
    if (!source) return answer(404, 'not found');
    if (req.method !== 'POST') return answer(405, 'send a POST');
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('error', () => { over = true; });
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      // The rest is read and dropped, up to requestTimeout: a sender still writing would see a broken connection in place of the answer.
      if (size > MAX_BODY) chunks.length = 0; else chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) return;
      try {
        if (size > MAX_BODY) throw new Refusal(413, `the body is larger than ${MAX_BODY} bytes`);
        take(sender, source, req.headers, Buffer.concat(chunks));
      } catch (e) {
        if (e instanceof Refusal) { warn(`${sender}: a delivery refused: ${e.message}`); return answer(e.status, e.message); }
        warn(`${sender}: a delivery not stored: ${message(e)}`);
        return answer(500, 'not stored');
      }
      answer(202, 'stored');
      wake();
    });
  });
  server.maxConnections = 64;
  return server;
}

// The marks of done past REPEAT go.
function prune(dir: string, now = Date.now()) {
  for (const name of readdirSync(doneIn(dir))) {
    const mark = join(doneIn(dir), name);
    if (now - (statSync(mark, { throwIfNoEntry: false })?.mtimeMs ?? now) >= REPEAT) rmSync(mark, { force: true });
  }
}

// The check of sender with its secret as cfg names it.
export const verifierOf = (cfg: Pick<Config, 'hooks'>, sender: string): Verify => {
  const source = cfg.hooks.sources[sender]!, key = `hooks.sources.${sender}.secret`;
  const secret = workerTools.configSecret(key, source.secret, cfg);
  try { return verifier(source, secret); } catch (e) { throw new Error(`${key}: ${message(e)}`); }
};

// The process of the intake. Each secret is read once, at its sender's first delivery, and one that cannot be read again after a minute at
// the earliest, so no sender makes its command run at each request.
export async function runIntake(level: LogLevel) {
  logAt(level);
  const cfg = loader(), { port, sources } = cfg.hooks;
  const read = new Map<string, { at: number; verify?: Verify; error?: unknown }>();
  const verify = (sender: string) => {
    let known = read.get(sender);
    if (!known || (!known.verify && Date.now() - known.at >= MINUTE)) {
      known = { at: Date.now() };
      try { known.verify = verifierOf(cfg, sender); } catch (e) { known.error = e; }
      read.set(sender, known);
    }
    if (!known.verify) throw known.error;
    return known.verify;
  };
  // The same line at most every 10 minutes, as anyone who reaches a tunnel can have a delivery refused.
  const said = new Map<string, number>();
  const warn = (line: string) => { if (Date.now() - (said.get(line) ?? 0) < 10 * MINUTE) return; said.set(line, Date.now()); log(`intake: ${line}`, 'warn'); };
  const wake = () => { try { wakeNow(); } catch (e) { warn(`the watcher was not woken, its next poll files the ticket: ${message(e)}`); } };
  const senders = Object.keys(sources), server = senders.length ? intakeServer({ sources, verify, dir: INTAKE, wake, warn }) : null;
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => process.exit(0));
  const clean = () => { if (server) prune(INTAKE); pruneChats(); };
  clean();
  setInterval(clean, DAY);
  // One whose supervisor was killed would hold the port against the next one's.
  const parent = process.ppid;
  setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 5_000);
  if (server) await new Promise<void>((listening, failed) => { server.once('error', failed); server.listen(port, LOCALHOST, listening); })
    .catch((e: unknown) => { log(`intake: port ${port} not opened, set another one with cedarloom config set hooks.port <port>: ${message(e)}`, 'error'); process.exit(1); });
  const chats = followChats(cfg, warn);
  log(`intake: ${[...(server ? [`listens on ${LOCALHOST}:${port} for ${senders.join(', ')}`] : []), ...(chats.length ? [`reads the messages of ${chats.join(', ')}`] : [])].join('; ')}`);
}
