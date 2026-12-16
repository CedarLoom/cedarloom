// Core bridge connecting Slack Block Kit actions to fixed-argv `cedarloom todo --json` and `cedarloom answer`.
import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { buildStepMessage, escapeMrkdwn, parseOwnerSteps, truncateCodePoints, type SlackMessagePayload } from './blocks.mts';
import {
  BOT_TOKEN,
  isObject,
  own,
  parseResponseUrl,
  SLACK_ENV_NAME,
  type AnswerLetter,
  type SlackSettings,
  type VerifiedAction,
} from './verify.mts';

export type CliResult = {
  status: number | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
  missing?: boolean;
  tooLarge?: boolean;
};

export type ResponseUrlPayload = {
  response_type: 'ephemeral' | 'in_channel';
  replace_original: boolean;
  unfurl_links: false;
  unfurl_media: false;
  text: string;
};

export type CliRunner = (args: readonly string[], timeoutMs: number) => Promise<CliResult>;
export type SlackPoster = (token: string, payload: SlackMessagePayload) => Promise<{ ok: boolean; ts?: string; error?: string }>;
export type ResponseUrlPoster = (url: string, payload: ResponseUrlPayload) => Promise<void>;

const CLI_TIMEOUT_MS = 30_000;
const MAX_CLI_BYTES = 1024 * 1024;
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
// Linear-time sensitive-line detector: catches tokens, credentials, local paths, JS stack frames (without matching ISO timestamps), and V8 error headers.
const SENSITIVE_LINE = /(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{10,}|xox[baprsed]-[A-Za-z0-9-]+|xapp-[A-Za-z0-9-]+|(?:Bearer|Basic)\s+\S+|https?:\/\/[^\s/:@]+:[^\s/@]+@|file:\/\/|\/(?:Users|home|var|tmp|private|etc|opt|root|mnt|usr|Volumes)\/|[A-Za-z]:\\|\bat\s+(?:[^\s(]+\s+\()?[^\s)]+\.[cm]?[jt]sx?:\d+:\d+\)?|^[A-Z]\w*Error:)/i;

/** Builds the fixed argument array for `cedarloom answer` with mandatory `--question <id>` (never invoked through a shell). */
export function answerArgs(target: string, letter: AnswerLetter, questionId: string): string[] {
  return ['answer', target, letter, '--question', questionId];
}

export function sanitizeOutput(raw: string, fallback: string, liveSecrets: readonly string[] = []): string {
  const plain = stripVTControlCharacters(raw)
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_TEXT, (ch) => (ch === '\n' ? '\n' : ''));
  for (const line of plain.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (SENSITIVE_LINE.test(trimmed)) return fallback;
    if (liveSecrets.some((secret) => secret.length >= 8 && trimmed.includes(secret))) return fallback;
    return truncateCodePoints(trimmed, 240);
  }
  return fallback;
}

/** Removes all SLACK_* variables and configured Slack token/secret env vars from the child `cedarloom` environment. */
export function childEnvWithoutSlackSecrets(
  env: NodeJS.ProcessEnv,
  settings?: Pick<SlackSettings, 'botTokenEnv' | 'signingSecretEnv'>,
): NodeJS.ProcessEnv {
  const copy: NodeJS.ProcessEnv = { ...env };
  for (const key of Object.keys(copy)) {
    if (key.startsWith('SLACK_')) delete copy[key];
  }
  if (settings) {
    delete copy[settings.botTokenEnv];
    delete copy[settings.signingSecretEnv];
  }
  return copy;
}

function isExecutableFile(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) return false;
    accessSync(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Resolves a program strictly from absolute PATH directories as a regular executable file so directories or relative PATH entries never match. */
export function resolveProgram(bin: string, env: NodeJS.ProcessEnv): string | null {
  if (isAbsolute(bin)) return isExecutableFile(bin) ? bin : null;
  const pathVal = env['PATH'] ?? '';
  for (const dir of pathVal.split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const candidate = join(dir, bin);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    /* group already gone */
  }
}

/** Runs `cedarloom` in its own detached process group with `shell: false`, `SIGKILL` group teardown, and 1 MiB output cap. */
export function defaultCliRunner(
  bin = 'cedarloom',
  env: NodeJS.ProcessEnv = process.env,
  settings?: Pick<SlackSettings, 'botTokenEnv' | 'signingSecretEnv'>,
): CliRunner {
  const cleanEnv = childEnvWithoutSlackSecrets(env, settings);
  return (args, timeoutMs) =>
    new Promise((resolveRun) => {
      const resolved = resolveProgram(bin, cleanEnv);
      if (!resolved) {
        resolveRun({ status: null, stdout: '', stderr: '', missing: true });
        return;
      }
      const child = spawn(resolved, [...args], {
        env: cleanEnv,
        shell: false,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      let totalBytes = 0;
      let exited = false;
      let settled = false;

      const done = (result: CliResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveRun(result);
      };

      const abort = (reason: 'timedOut' | 'tooLarge') => {
        if (settled) return;
        if (!exited) killGroup(child.pid);
        child.stdout.destroy();
        child.stderr.destroy();
        done({
          status: null,
          stdout: Buffer.concat(outChunks).toString('utf8'),
          stderr: Buffer.concat(errChunks).toString('utf8'),
          ...(reason === 'timedOut' ? { timedOut: true } : { tooLarge: true }),
        });
      };

      const timer = setTimeout(() => abort('timedOut'), timeoutMs);

      const onData = (target: Buffer[]) => (chunk: Buffer) => {
        if (settled) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_CLI_BYTES) {
          abort('tooLarge');
          return;
        }
        target.push(chunk);
      };

      child.stdout.on('data', onData(outChunks));
      child.stderr.on('data', onData(errChunks));
      child.on('exit', () => { exited = true; });
      child.on('error', (error: NodeJS.ErrnoException) => {
        if (!exited) killGroup(child.pid);
        done({ status: null, stdout: '', stderr: '', ...(error.code === 'ENOENT' ? { missing: true } : {}) });
      });
      child.on('close', (code) => {
        done({
          status: code,
          stdout: Buffer.concat(outChunks).toString('utf8'),
          stderr: Buffer.concat(errChunks).toString('utf8'),
        });
      });
    });
}

export async function postSlackMessage(
  token: string,
  payload: SlackMessagePayload,
): Promise<{ ok: boolean; ts?: string; error?: string }> {
  if (!BOT_TOKEN.test(token)) return { ok: false, error: 'Invalid Slack bot token format.' };
  let response: Response;
  try {
    response = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    return { ok: false, error: sanitizeOutput(error instanceof Error ? error.message : '', 'Slack API request failed.', [token]) };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, error: `Slack API HTTP ${response.status}` };
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return { ok: false, error: 'Slack API returned malformed JSON' };
  }
  if (!isObject(data)) return { ok: false, error: 'Slack API returned non-object JSON' };
  const ok = own(data, 'ok') === true;
  const ts = own(data, 'ts');
  const err = own(data, 'error');
  return {
    ok,
    ...(typeof ts === 'string' ? { ts } : {}),
    ...(typeof err === 'string' ? { error: err } : {}),
  };
}

/** Posts a Slack callback update strictly to a re-validated official Slack response_url and drains/checks the HTTP response. */
export async function postSlackResponseUrl(url: string, payload: ResponseUrlPayload): Promise<void> {
  const safeUrl = parseResponseUrl(url);
  if (!safeUrl) throw new Error('Refused non-Slack response_url.');
  const response = await fetch(safeUrl, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel().catch(() => undefined);
  if (!response.ok) throw new Error(`Slack response_url HTTP ${response.status}`);
}

function validatedEnvName(candidate: string | undefined, fallback: string): string {
  const name = candidate ?? fallback;
  return SLACK_ENV_NAME.test(name) ? name : 'invalid env name';
}

/** Formats the configured Slack extension settings for `cedarloom ext run slack status` (secrets stay out of scrubbed ext env). */
export function statusView(settings: Partial<SlackSettings>): {
  stats: { label: string; value: string; detail?: string }[];
} {
  return {
    stats: [
      { label: 'Channel', value: settings.channel ?? 'Not configured' },
      { label: 'Owner Slack user', value: settings.ownerSlackUserId ?? 'Not configured' },
      { label: 'Workspace', value: settings.teamId ?? 'Not configured' },
      { label: 'Bot token env', value: validatedEnvName(settings.botTokenEnv, 'SLACK_BOT_TOKEN') },
      { label: 'Signing secret env', value: validatedEnvName(settings.signingSecretEnv, 'SLACK_SIGNING_SECRET') },
    ],
  };
}

export type PostStepsResult = {
  posted: number;
  skipped: number;
  errors: { target: string; reason: string }[];
  messages: { target: string; channel: string; options: number; ts?: string }[];
};

export async function postOwnerSteps(opts: {
  settings: SlackSettings;
  botToken: string;
  runCli: CliRunner;
  postSlack?: SlackPoster;
}): Promise<PostStepsResult> {
  if (!BOT_TOKEN.test(opts.botToken)) {
    throw new Error(`Missing or invalid Slack bot token in environment variable ${opts.settings.botTokenEnv} (expected xoxb-...).`);
  }
  const todo = await opts.runCli(['todo', '--json'], CLI_TIMEOUT_MS);
  if (todo.missing) throw new Error('cedarloom CLI not found on PATH.');
  if (todo.status !== 0 && todo.status !== 1) {
    throw new Error(sanitizeOutput(todo.stderr, 'cedarloom todo --json failed.', [opts.botToken]));
  }
  if (todo.status === 1 && !todo.stdout.trim()) {
    throw new Error(sanitizeOutput(todo.stderr, 'cedarloom todo --json failed.', [opts.botToken]));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(todo.stdout);
  } catch {
    throw new Error('cedarloom todo --json returned invalid JSON.');
  }
  const { answerable, skipped } = parseOwnerSteps(parsed);
  const poster = opts.postSlack ?? postSlackMessage;
  const messages: PostStepsResult['messages'] = [];
  const errors: PostStepsResult['errors'] = [];
  for (const step of answerable) {
    const payload = buildStepMessage(opts.settings.channel, step);
    let sent: { ok: boolean; ts?: string; error?: string };
    try {
      sent = await poster(opts.botToken, payload);
    } catch (error) {
      errors.push({
        target: step.target,
        reason: sanitizeOutput(error instanceof Error ? error.message : '', 'Slack API post failed.', [opts.botToken]),
      });
      continue;
    }
    if (!sent.ok) {
      errors.push({ target: step.target, reason: sanitizeOutput(sent.error ?? '', 'Slack API post failed.', [opts.botToken]) });
      continue;
    }
    messages.push({
      target: step.target,
      channel: opts.settings.channel,
      options: step.options.length,
      ...(sent.ts !== undefined ? { ts: sent.ts } : {}),
    });
  }
  return { posted: messages.length, skipped, errors, messages };
}

export type InteractionOutcome = {
  ok: boolean;
  status: number;
  target?: string;
  letter?: AnswerLetter;
  summary?: string;
  reason?: string;
};

/** Executes `cedarloom answer` for an already-verified owner action under a case-insensitive per-target lock and logs one audit line. */
export async function deliverVerifiedAction(opts: {
  action: VerifiedAction;
  runCli: CliRunner;
  inFlight: Set<string>;
  liveSecrets?: readonly string[];
  audit?: (line: string) => void;
}): Promise<InteractionOutcome> {
  const { target, letter, questionId } = opts.action;
  const lockKey = target.toLowerCase();
  const audit = opts.audit ?? ((line) => { process.stderr.write(`${line}\n`); });
  const secrets = opts.liveSecrets ?? [];
  if (opts.inFlight.has(lockKey)) {
    return { ok: false, status: 409, target, letter, reason: `An answer for ${target} is already in progress.` };
  }
  opts.inFlight.add(lockKey);
  try {
    const result = await opts.runCli(answerArgs(target, letter, questionId), CLI_TIMEOUT_MS);
    if (result.status === 0) {
      const summary = escapeMrkdwn(sanitizeOutput(result.stdout, `Answered ${letter} on ${target}.`, secrets), 240);
      audit(`slack-answer target=${target} letter=${letter} question=${questionId} ok=true`);
      return { ok: true, status: 200, target, letter, summary };
    }
    if (result.missing) {
      audit(`slack-answer target=${target} letter=${letter} question=${questionId} ok=false code=missing`);
      return { ok: false, status: 503, target, letter, reason: 'cedarloom CLI was not found on PATH.' };
    }
    if (result.timedOut) {
      audit(`slack-answer target=${target} letter=${letter} question=${questionId} ok=false code=timeout`);
      return { ok: false, status: 504, target, letter, reason: 'cedarloom answer timed out. Check GitHub before retrying.' };
    }
    if (result.tooLarge) {
      audit(`slack-answer target=${target} letter=${letter} question=${questionId} ok=false code=too-large`);
      return { ok: false, status: 502, target, letter, reason: 'cedarloom answer output exceeded limit. Check GitHub before retrying.' };
    }
    const reason = escapeMrkdwn(sanitizeOutput(result.stderr, 'cedarloom answer refused the reply.', secrets), 240);
    audit(`slack-answer target=${target} letter=${letter} question=${questionId} ok=false code=refused`);
    return { ok: false, status: 422, target, letter, reason };
  } finally {
    opts.inFlight.delete(lockKey);
  }
}
