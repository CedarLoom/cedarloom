// Slack webhook signature verification over raw bytes, fail-closed replay protection, and strict validation of owner identity and answer arguments.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type AnswerLetter = 'A' | 'B' | 'C' | 'D';

export type SlackSettings = {
  channel: string;
  ownerSlackUserId: string;
  teamId: string;
  botTokenEnv: string;
  signingSecretEnv: string;
};

export type VerifiedAction = {
  target: string;
  letter: AnswerLetter;
  questionId: string;
  userId: string;
  channelId: string;
  responseUrl?: string;
};

export type VerifyResult =
  | { ok: true; action: VerifiedAction }
  | { ok: false; status: number; code: string; message: string; responseUrl?: string };

export const CHANNEL_ID = /^[CGD][A-Z0-9]{8,20}$/;
export const USER_ID = /^[UW][A-Z0-9]{8,20}$/;
export const TEAM_ID = /^[TE][A-Z0-9]{8,20}$/;
export const SLACK_ENV_NAME = /^SLACK_[A-Z0-9_]{1,58}$/;
export const BOT_TOKEN = /^xoxb-[A-Za-z0-9-]+$/;
const ALLOWED_SETTING_KEYS = new Set(['channel', 'owner-slack-user-id', 'team-id', 'bot-token-env', 'signing-secret-env']);
const SIGNATURE = /^v0=([0-9a-f]{64})$/;
const TIMESTAMP = /^[1-9]\d{8,11}$/;
const TARGET_SEG = /^(?!\.+$)[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const NUMBER_SEG = /^[1-9]\d{0,9}$/;
const QUESTION_ID = /^[A-Za-z0-9_][A-Za-z0-9._+/=-]{0,127}$/;
const LETTERS = new Set<string>(['A', 'B', 'C', 'D']);
const RESPONSE_HOSTS = new Set<string>(['hooks.slack.com', 'hooks.slack-gov.com']);

export const MAX_TIMESTAMP_SKEW_SECONDS = 300;
export const MAX_FUTURE_SKEW_SECONDS = 60;
export const MIN_SIGNING_SECRET_LENGTH = 32;
const DEFAULT_MAX_REPLAY_ENTRIES = 1024;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const own = (obj: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(obj, key) ? obj[key] : undefined;

export function isAnswerLetter(value: unknown): value is AnswerLetter {
  return typeof value === 'string' && LETTERS.has(value);
}

/** Strict repo#number parser matching CedarLoom targets (2 or 3 path segments, no leading hyphen, dot segments, `.git`, or leading zeros). */
export function isValidRepoTarget(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const hash = value.indexOf('#');
  if (hash <= 0 || value.indexOf('#', hash + 1) !== -1) return false;
  const slug = value.slice(0, hash);
  const num = value.slice(hash + 1);
  if (!NUMBER_SEG.test(num) || slug.endsWith('.git')) return false;
  const segments = slug.split('/');
  if (segments.length < 2 || segments.length > 3) return false;
  return segments.every((seg) => TARGET_SEG.test(seg) && seg !== '.' && seg !== '..');
}

export function isValidQuestionId(value: unknown): value is string {
  return typeof value === 'string' && QUESTION_ID.test(value) && !value.includes('..');
}

export function parseSettings(raw: unknown): SlackSettings | string {
  if (!isObject(raw)) return 'settings must be a JSON object';
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_SETTING_KEYS.has(key)) return `settings contains unknown key: ${key}`;
  }
  const channel = own(raw, 'channel');
  if (typeof channel !== 'string' || !CHANNEL_ID.test(channel)) return 'settings.channel must be a valid Slack channel id';
  const ownerSlackUserId = own(raw, 'owner-slack-user-id');
  if (typeof ownerSlackUserId !== 'string' || !USER_ID.test(ownerSlackUserId)) return 'settings.owner-slack-user-id must be a valid Slack user id';
  const teamId = own(raw, 'team-id');
  if (typeof teamId !== 'string' || !TEAM_ID.test(teamId)) return 'settings.team-id must be a valid Slack workspace or enterprise id';
  const botTokenEnv = own(raw, 'bot-token-env') ?? 'SLACK_BOT_TOKEN';
  if (typeof botTokenEnv !== 'string' || !SLACK_ENV_NAME.test(botTokenEnv)) return 'settings.bot-token-env must be a SLACK_* env var name';
  const signingSecretEnv = own(raw, 'signing-secret-env') ?? 'SLACK_SIGNING_SECRET';
  if (typeof signingSecretEnv !== 'string' || !SLACK_ENV_NAME.test(signingSecretEnv)) return 'settings.signing-secret-env must be a SLACK_* env var name';
  return {
    channel,
    ownerSlackUserId,
    teamId,
    botTokenEnv,
    signingSecretEnv,
  };
}

export type ReplayStatus = 'ok' | 'replayed' | 'full';

/** Bounded fail-closed replay cache: expires entries after their signature window and refuses new entries rather than evicting live ones. */
export class ReplayCache {
  private readonly seen = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_REPLAY_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  /** Records a signature digest until expiresAt; returns 'replayed' if already seen or 'full' if capacity is exhausted. */
  checkAndStore(key: string, nowSeconds: number, expiresAt: number): ReplayStatus {
    for (const [k, exp] of this.seen) {
      if (exp <= nowSeconds) this.seen.delete(k);
    }
    const existing = this.seen.get(key);
    if (existing !== undefined && existing > nowSeconds) return 'replayed';
    if (this.seen.size >= this.maxEntries) return 'full';
    this.seen.set(key, expiresAt);
    return 'ok';
  }
}

function computeSignatureBytes(signingSecret: string, timestamp: string, rawBody: string | Buffer): Buffer {
  const bodyBuf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  return createHmac('sha256', signingSecret)
    .update(Buffer.concat([Buffer.from(`v0:${timestamp}:`, 'utf8'), bodyBuf]))
    .digest();
}

export function signSlackRequest(signingSecret: string, timestamp: string, rawBody: string | Buffer): string {
  return `v0=${computeSignatureBytes(signingSecret, timestamp, rawBody).toString('hex')}`;
}

export type SignatureCheck =
  | { ok: true; timestamp: number; nowSeconds: number; replayKey: string; expiresAt: number }
  | { ok: false; code: string; message: string };

/** Verifies Slack v0 HMAC-SHA256 signature over raw bytes and timestamp skew (5 min past, 60 s future). */
export function verifySlackSignature(
  signingSecret: string,
  timestampHeader: string | undefined,
  signatureHeader: string | undefined,
  rawBody: string | Buffer,
  nowMs = Date.now(),
): SignatureCheck {
  if (!signingSecret || signingSecret.length < MIN_SIGNING_SECRET_LENGTH) {
    return { ok: false, code: 'missing-secret', message: 'Slack signing secret is missing or shorter than 32 characters.' };
  }
  if (!timestampHeader || !TIMESTAMP.test(timestampHeader)) {
    return { ok: false, code: 'bad-timestamp', message: 'Missing or invalid Slack request timestamp.' };
  }
  const ts = Number(timestampHeader);
  const nowSeconds = Math.floor(nowMs / 1000);
  if (
    !Number.isSafeInteger(nowSeconds)
    || !Number.isSafeInteger(ts)
    || !(nowSeconds - ts <= MAX_TIMESTAMP_SKEW_SECONDS && ts - nowSeconds <= MAX_FUTURE_SKEW_SECONDS)
  ) {
    return { ok: false, code: 'stale-timestamp', message: 'Slack request timestamp is outside the replay window.' };
  }
  const match = signatureHeader ? SIGNATURE.exec(signatureHeader) : null;
  if (!match?.[1]) return { ok: false, code: 'bad-signature', message: 'Missing or malformed Slack signature.' };
  const expected = computeSignatureBytes(signingSecret, timestampHeader, rawBody);
  const actual = Buffer.from(match[1], 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return { ok: false, code: 'invalid-signature', message: 'Slack request signature verification failed.' };
  }
  return {
    ok: true,
    timestamp: ts,
    nowSeconds,
    replayKey: `${timestampHeader}:${match[1]}`,
    expiresAt: ts + MAX_TIMESTAMP_SKEW_SECONDS + 1,
  };
}

function parseButtonValue(rawValue: unknown): { target: string; letter: AnswerLetter; questionId: string } | null {
  if (typeof rawValue !== 'string' || rawValue.length === 0 || rawValue.length > 512) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    return null;
  }
  if (!isObject(parsed)) return null;
  const target = own(parsed, 'target');
  const letter = own(parsed, 'letter');
  const questionId = own(parsed, 'questionId');
  if (!isValidRepoTarget(target) || !isAnswerLetter(letter) || !isValidQuestionId(questionId)) return null;
  return { target, letter, questionId };
}

/** Accepts only Slack's official webhook hosts (`https://hooks.slack.com/actions/...` or `hooks.slack-gov.com`) on default port 443 with no userinfo. */
export function parseResponseUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== 'https:'
      || !RESPONSE_HOSTS.has(parsed.hostname)
      || parsed.port !== ''
      || parsed.username !== ''
      || parsed.password !== ''
      || !parsed.pathname.startsWith('/actions/')
    ) {
      return undefined;
    }
    const host = parsed.hostname === 'hooks.slack-gov.com' ? 'hooks.slack-gov.com' : 'hooks.slack.com';
    return `https://${host}${parsed.pathname}${parsed.search}`;
  } catch {
    return undefined;
  }
}

function teamMatches(expected: string, payload: Record<string, unknown>, user: Record<string, unknown>): boolean {
  if (expected.startsWith('E')) {
    const enterprise = own(payload, 'enterprise');
    return isObject(enterprise) && own(enterprise, 'id') === expected;
  }
  const team = own(payload, 'team');
  const teamId = isObject(team) ? own(team, 'id') : undefined;
  if (teamId !== expected) return false;
  const userTeamId = own(user, 'team_id');
  return userTeamId === undefined || userTeamId === expected;
}

/** Verifies signature over raw bytes, payload shape, non-bot owner Slack user id, channel/container, team/enterprise id, button payload, and post-auth replay deduplication. */
export function verifyInteractionRequest(input: {
  rawBody: string | Buffer;
  timestamp: string | undefined;
  signature: string | undefined;
  signingSecret: string;
  settings: SlackSettings;
  nowMs?: number;
  replay?: ReplayCache;
}): VerifyResult {
  const sig = verifySlackSignature(
    input.signingSecret,
    input.timestamp,
    input.signature,
    input.rawBody,
    input.nowMs,
  );
  if (!sig.ok) return { ok: false, status: 401, code: sig.code, message: sig.message };

  const rawText = typeof input.rawBody === 'string' ? input.rawBody : input.rawBody.toString('utf8');
  const params = new URLSearchParams(rawText);
  const payloads = params.getAll('payload');
  if (payloads.length !== 1 || !payloads[0]) {
    return { ok: false, status: 400, code: 'missing-payload', message: 'Expected exactly one Slack interaction payload parameter.' };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(payloads[0]);
  } catch {
    return { ok: false, status: 400, code: 'invalid-payload', message: 'Malformed JSON in Slack interaction payload.' };
  }
  if (!isObject(payload) || own(payload, 'type') !== 'block_actions') {
    return { ok: false, status: 400, code: 'unsupported-type', message: 'Unsupported Slack interaction type.' };
  }

  const responseUrl = parseResponseUrl(own(payload, 'response_url'));
  const withResponse = responseUrl !== undefined ? { responseUrl } : {};

  const user = own(payload, 'user');
  if (!isObject(user)) {
    return { ok: false, status: 403, code: 'unauthorized-user', message: 'Only the configured CedarLoom owner may answer.', ...withResponse };
  }
  if (own(user, 'is_bot') === true || own(user, 'is_app_user') === true || Boolean(own(user, 'bot_id'))) {
    return { ok: false, status: 403, code: 'bot-user', message: 'Bot and app accounts may not answer owner steps.', ...withResponse };
  }
  const userId = own(user, 'id');
  if (typeof userId !== 'string' || !USER_ID.test(userId) || userId !== input.settings.ownerSlackUserId) {
    return { ok: false, status: 403, code: 'unauthorized-user', message: 'Only the configured CedarLoom owner may answer.', ...withResponse };
  }

  const channel = own(payload, 'channel');
  const channelId = isObject(channel) ? own(channel, 'id') : undefined;
  if (typeof channelId !== 'string' || channelId !== input.settings.channel) {
    return { ok: false, status: 403, code: 'wrong-channel', message: 'Answers are accepted only from the configured CedarLoom channel.', ...withResponse };
  }
  const container = own(payload, 'container');
  if (container !== undefined) {
    if (!isObject(container) || own(container, 'type') !== 'message' || own(container, 'channel_id') !== input.settings.channel) {
      return { ok: false, status: 403, code: 'wrong-container', message: 'Answers are accepted only from messages in the configured channel.', ...withResponse };
    }
  }

  if (!teamMatches(input.settings.teamId, payload, user)) {
    return { ok: false, status: 403, code: 'wrong-team', message: 'Answers are accepted only from the configured Slack workspace.', ...withResponse };
  }

  const actions = own(payload, 'actions');
  if (!Array.isArray(actions) || actions.length !== 1 || !isObject(actions[0])) {
    return { ok: false, status: 400, code: 'invalid-action', message: 'Expected a single button action.' };
  }
  const action = actions[0];
  if (own(action, 'type') !== 'button') {
    return { ok: false, status: 400, code: 'invalid-action', message: 'Expected a button action.' };
  }
  const actionId = own(action, 'action_id');
  const parsed = parseButtonValue(own(action, 'value'));
  if (typeof actionId !== 'string' || !parsed || actionId !== `cedarloom_answer_${parsed.letter}`) {
    return { ok: false, status: 400, code: 'invalid-button', message: 'Invalid CedarLoom answer button payload.' };
  }

  // Record replay entry only after authorization succeeds so non-owner clicks cannot fill the replay cache.
  if (input.replay) {
    const state = input.replay.checkAndStore(sig.replayKey, sig.nowSeconds, sig.expiresAt);
    if (state === 'replayed') {
      return { ok: false, status: 401, code: 'replayed-request', message: 'Slack request signature has already been processed.' };
    }
    if (state === 'full') {
      return { ok: false, status: 503, code: 'replay-cache-full', message: 'Slack replay protection cache is temporarily full.' };
    }
  }

  return {
    ok: true,
    action: {
      ...parsed,
      userId,
      channelId,
      ...withResponse,
    },
  };
}
