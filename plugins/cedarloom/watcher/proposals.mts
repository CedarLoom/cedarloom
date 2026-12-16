// Local proposals store in the watcher's state folder (proposals.jsonl): list open, filed or dismissed proposals, file an open
// proposal as an issue through its repository's configured issue provider, or dismiss one so its fingerprint stays suppressed.
// Usage: node watcher/proposals.mts list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog|kaizen|maintain] [--json]
//        node watcher/proposals.mts file <id> [--json]
//        node watcher/proposals.mts dismiss <id> [--reason <text>] [--json]
// Exit 0 ok, 1 refused or failed, 2 bad input.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveConfig } from '../core/config.mts';
import { help } from '../core/help.mts';
import { withLock } from '../core/lock.mts';
import { hosted, REPO_NAME, standalone, type Hosted } from '../core/registry.mts';
import { stateFolder } from '../core/state.mts';
import type { Run } from '../providers/repository/contract.mts';
import { escaped } from './policy.mjs';

export const ORIGINS = ['backlog', 'kaizen', 'maintain'] as const;
export type ProposalOrigin = (typeof ORIGINS)[number];
export const STATUSES = ['open', 'filed', 'dismissed'] as const;
export type ProposalStatus = (typeof STATUSES)[number];

export type ProposalInput = {
  key: string;
  issues?: number[];
  title: string;
  why: string;
  impact: string;
  evidence: string;
  removal: boolean;
  body: string;
};

export type ProposalCreatedEvent = {
  event: 'proposal.created';
  id: string;
  fingerprint: string;
  origin: ProposalOrigin;
  repo: string;
  key: string;
  issues?: number[];
  title: string;
  why: string;
  impact: string;
  evidence: string;
  removal: boolean;
  body: string;
  at: string;
};

export type ProposalDismissedEvent = {
  event: 'proposal.dismissed';
  id: string;
  fingerprint: string;
  reason?: string;
  at: string;
};

export type ProposalFiledEvent = {
  event: 'proposal.filed';
  id: string;
  fingerprint: string;
  repo: string;
  issue: number | null;
  url: string;
  at: string;
};

export type ProposalUndismissedEvent = {
  event: 'proposal.undismissed';
  id: string;
  fingerprint: string;
  reason?: string;
  at: string;
};

export type ProposalLinkedEvent = {
  event: 'proposal.linked';
  id: string;
  fingerprint: string;
  repo: string;
  issue: number;
  url?: string;
  at: string;
};

export type ProposalEvent =
  | ProposalCreatedEvent
  | ProposalDismissedEvent
  | ProposalUndismissedEvent
  | ProposalFiledEvent
  | ProposalLinkedEvent;

export type Proposal = {
  id: string;
  fingerprint: string;
  origin: ProposalOrigin;
  repo: string;
  key: string;
  issues?: number[];
  title: string;
  why: string;
  impact: string;
  evidence: string;
  removal: boolean;
  body: string;
  status: ProposalStatus;
  createdAt: string;
  updatedAt: string;
  dismissedAt?: string;
  dismissReason?: string;
  filedAt?: string;
  issue?: number | null;
  url?: string;
};

const MAX_TITLE = 200;
const MAX_FIELD = 500;
const MAX_BODY = 6_000;
const MAX_REASON = 500;
const PROPOSAL_ID = /^[a-f0-9]{12}$/;
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const LOCK_WAIT_MS = 5_000;

export class ProposalBadInput extends Error {}
export class ProposalRefused extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const line = (s: string) => s.replace(/\s+/g, ' ').trim();
const lf = (text: string) => text.replace(/\r\n?|\u2028|\u2029/g, '\n');
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const firstLine = (e: unknown) => {
  const x = e as { stderr?: unknown; message?: unknown };
  return String(x.stderr || x.message || e).trim().split('\n')[0] ?? '';
};

// Proposals JSONL path in the watcher's state folder: $XDG_STATE_HOME/cedarloom/watcher/proposals.jsonl.
export const proposalsFile = (env: NodeJS.ProcessEnv = process.env) => join(stateFolder(env), 'watcher', 'proposals.jsonl');

// Deterministic fingerprint of a proposal from its origin, repository (case-insensitive) and canonical key.
export function fingerprintOf(origin: ProposalOrigin, repo: string, key: string): string {
  return createHash('sha256').update(JSON.stringify([origin, repo.toLowerCase(), line(key)])).digest('hex');
}

// Short deterministic proposal ID derived from its fingerprint.
export const proposalIdOf = (fingerprint: string) => fingerprint.slice(0, 12);

// Validates and normalizes one proposal before writing to proposals.jsonl.
export function checkProposal(item: ProposalInput, at: string): ProposalInput {
  for (const field of ['key', 'title', 'why', 'impact', 'evidence'] as const) {
    const max = field === 'title' ? MAX_TITLE : MAX_FIELD;
    if (typeof item[field] !== 'string' || !line(item[field]) || line(item[field]).length > max) {
      throw new ProposalBadInput(`${at}: ${field} must be one line of 1 to ${max} characters`);
    }
  }
  if (typeof item.removal !== 'boolean') throw new ProposalBadInput(`${at}: removal must be true or false`);
  if (typeof item.body !== 'string' || !item.body.trim() || item.body.length > MAX_BODY) {
    throw new ProposalBadInput(`${at}: body must be the issue body, 1 to ${MAX_BODY} characters`);
  }
  let issues: number[] | undefined;
  if (item.issues !== undefined) {
    if (!Array.isArray(item.issues) || item.issues.length === 0 || !item.issues.every((n) => Number.isSafeInteger(n) && n >= 1) || new Set(item.issues).size !== item.issues.length) {
      throw new ProposalBadInput(`${at}: issues must be a list of distinct issue numbers`);
    }
    issues = [...item.issues].sort((a, b) => a - b);
  }
  return {
    key: line(item.key),
    ...(issues ? { issues } : {}),
    title: line(item.title),
    why: line(item.why),
    impact: line(item.impact),
    evidence: line(item.evidence),
    removal: item.removal,
    body: lf(item.body).trim(),
  };
}

function readText(file: string): string | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

function appendEvents(file: string, events: ProposalEvent[]) {
  if (!events.length) return;
  const payload = `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, payload);
  } finally {
    closeSync(fd);
  }
}

// Reads and validates every JSONL event in file; an absent file returns [].
export function readProposalEvents(file: string = proposalsFile()): ProposalEvent[] {
  const text = readText(file);
  if (text === null) return [];
  const events: ProposalEvent[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]?.trim() ?? '';
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new Error(`${file}:${i + 1}: invalid JSON (${firstLine(e)})`);
    }
    if (!isObject(parsed) || typeof parsed['event'] !== 'string' || typeof parsed['id'] !== 'string' || typeof parsed['fingerprint'] !== 'string' || typeof parsed['at'] !== 'string') {
      throw new Error(`${file}:${i + 1}: not a proposal event`);
    }
    const kind = parsed['event'];
    if (kind === 'proposal.created') {
      const origin = parsed['origin'];
      const issues = parsed['issues'];
      const validIssues = issues === undefined || (Array.isArray(issues) && issues.every((n) => Number.isSafeInteger(n) && (n as number) >= 1));
      if (
        typeof origin !== 'string' ||
        !(ORIGINS as readonly string[]).includes(origin) ||
        typeof parsed['repo'] !== 'string' ||
        !REPO_NAME.test(parsed['repo']) ||
        typeof parsed['key'] !== 'string' ||
        !parsed['key'] ||
        typeof parsed['title'] !== 'string' ||
        typeof parsed['why'] !== 'string' ||
        typeof parsed['impact'] !== 'string' ||
        typeof parsed['evidence'] !== 'string' ||
        typeof parsed['removal'] !== 'boolean' ||
        typeof parsed['body'] !== 'string' ||
        !validIssues
      ) {
        throw new Error(`${file}:${i + 1}: invalid proposal.created event`);
      }
      events.push(parsed as ProposalCreatedEvent);
    } else if (kind === 'proposal.dismissed') {
      if (parsed['reason'] !== undefined && typeof parsed['reason'] !== 'string') {
        throw new Error(`${file}:${i + 1}: invalid proposal.dismissed event`);
      }
      events.push(parsed as ProposalDismissedEvent);
    } else if (kind === 'proposal.undismissed') {
      if (parsed['reason'] !== undefined && typeof parsed['reason'] !== 'string') {
        throw new Error(`${file}:${i + 1}: invalid proposal.undismissed event`);
      }
      events.push(parsed as ProposalUndismissedEvent);
    } else if (kind === 'proposal.filed') {
      const issue = parsed['issue'];
      if (
        typeof parsed['repo'] !== 'string' ||
        !REPO_NAME.test(parsed['repo']) ||
        typeof parsed['url'] !== 'string' ||
        !parsed['url'] ||
        (issue !== null && (!Number.isSafeInteger(issue) || (issue as number) < 1))
      ) {
        throw new Error(`${file}:${i + 1}: invalid proposal.filed event`);
      }
      events.push(parsed as ProposalFiledEvent);
    } else if (kind === 'proposal.linked') {
      const issue = parsed['issue'];
      const url = parsed['url'];
      if (
        typeof parsed['repo'] !== 'string' ||
        !REPO_NAME.test(parsed['repo']) ||
        !Number.isSafeInteger(issue) ||
        (issue as number) < 1 ||
        (url !== undefined && (typeof url !== 'string' || !url))
      ) {
        throw new Error(`${file}:${i + 1}: invalid proposal.linked event`);
      }
      events.push(parsed as ProposalLinkedEvent);
    } else {
      throw new Error(`${file}:${i + 1}: unknown proposal event ${kind}`);
    }
  }
  return events;
}

// Folds proposal events into current proposals and suppressed fingerprints (open, dismissed, or filed).
export function foldProposalEvents(events: ProposalEvent[]) {
  const byFingerprint = new Map<string, Proposal>();
  const dismissedOnly = new Set<string>();
  for (const e of events) {
    if (e.event === 'proposal.created') {
      if (byFingerprint.has(e.fingerprint) || dismissedOnly.has(e.fingerprint)) continue;
      byFingerprint.set(e.fingerprint, {
        id: e.id,
        fingerprint: e.fingerprint,
        origin: e.origin,
        repo: e.repo,
        key: e.key,
        ...(e.issues ? { issues: e.issues } : {}),
        title: e.title,
        why: e.why,
        impact: e.impact,
        evidence: e.evidence,
        removal: e.removal,
        body: e.body,
        status: 'open',
        createdAt: e.at,
        updatedAt: e.at,
      });
    } else if (e.event === 'proposal.dismissed') {
      const existing = byFingerprint.get(e.fingerprint);
      if (existing) {
        existing.status = 'dismissed';
        existing.dismissedAt = e.at;
        existing.updatedAt = e.at;
        if (e.reason !== undefined) existing.dismissReason = e.reason;
      } else {
        dismissedOnly.add(e.fingerprint);
      }
    } else if (e.event === 'proposal.undismissed') {
      dismissedOnly.delete(e.fingerprint);
      const existing = byFingerprint.get(e.fingerprint);
      if (existing && existing.status === 'dismissed') {
        existing.status = 'open';
        delete existing.dismissedAt;
        delete existing.dismissReason;
        existing.updatedAt = e.at;
      }
    } else if (e.event === 'proposal.filed') {
      const existing = byFingerprint.get(e.fingerprint);
      if (existing) {
        existing.status = 'filed';
        existing.filedAt = e.at;
        existing.updatedAt = e.at;
        existing.issue = e.issue;
        existing.url = e.url;
      }
    } else if (e.event === 'proposal.linked') {
      const existing = byFingerprint.get(e.fingerprint);
      if (existing) {
        existing.issue = e.issue;
        if (e.url !== undefined) existing.url = e.url;
        existing.updatedAt = e.at;
      }
    }
  }
  const suppressed = new Map<string, string>();
  for (const fp of dismissedOnly) suppressed.set(fp, 'suppressed (dismissed)');
  for (const p of byFingerprint.values()) {
    if (p.status === 'dismissed') suppressed.set(p.fingerprint, 'suppressed (dismissed)');
    else if (p.status === 'filed') suppressed.set(p.fingerprint, p.issue !== null && p.issue !== undefined ? `already filed as #${p.issue}` : 'already filed');
    else suppressed.set(p.fingerprint, 'already proposed');
  }
  return { proposals: [...byFingerprint.values()], suppressed };
}

export const foldProposals = (events: ProposalEvent[]): Proposal[] => foldProposalEvents(events).proposals;

// Records local proposal.created events in proposals.jsonl, skipping suppressed and duplicate fingerprints and creating zero tracker issues.
export function recordProposals({
  origin,
  repo,
  items,
  now = new Date(),
  dryRun = false,
  file = proposalsFile(),
}: {
  origin: ProposalOrigin;
  repo: string;
  items: ProposalInput[];
  now?: Date;
  dryRun?: boolean;
  file?: string;
}) {
  if (!REPO_NAME.test(repo)) throw new ProposalBadInput(`not a repository as owner/repo: ${repo}`);
  const checked = items.map((item, i) => checkProposal(item, `proposal ${i + 1}`));
  const at = now.toISOString();

  const plan = () => {
    const { suppressed } = foldProposalEvents(readProposalEvents(file));
    const added: { id: string; fingerprint: string; title: string }[] = [];
    const skipped: { id: string; fingerprint: string; title: string; why: string }[] = [];
    const toAppend: ProposalCreatedEvent[] = [];
    for (const item of checked) {
      const fingerprint = fingerprintOf(origin, repo, item.key);
      const id = proposalIdOf(fingerprint);
      const why = suppressed.get(fingerprint);
      if (why) {
        skipped.push({ id, fingerprint, title: item.title, why });
        continue;
      }
      suppressed.set(fingerprint, 'already proposed');
      toAppend.push({
        event: 'proposal.created',
        id,
        fingerprint,
        origin,
        repo,
        key: item.key,
        ...(item.issues ? { issues: item.issues } : {}),
        title: item.title,
        why: item.why,
        impact: item.impact,
        evidence: item.evidence,
        removal: item.removal,
        body: item.body,
        at,
      });
      added.push({ id, fingerprint, title: item.title });
    }
    if (!dryRun) appendEvents(file, toAppend);
    return { ...(dryRun ? { dryRun: true as const } : {}), file, added, skipped };
  };

  if (dryRun) return plan();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return withLock(`${file}.lock`, plan, LOCK_WAIT_MS);
}

// Lists folded proposals filtered by status (open by default), repository and origin.
export function listProposals({
  status = 'open',
  repo,
  origin,
  file = proposalsFile(),
}: {
  status?: ProposalStatus | 'all';
  repo?: string;
  origin?: ProposalOrigin;
  file?: string;
} = {}): Proposal[] {
  return foldProposals(readProposalEvents(file)).filter((p) =>
    (status === 'all' || p.status === status) &&
    (repo === undefined || same(p.repo, repo)) &&
    (origin === undefined || p.origin === origin));
}

// Dismisses an open proposal so its fingerprint stays suppressed across future runs.
export function dismissProposal({
  id,
  reason,
  now = new Date(),
  file = proposalsFile(),
}: {
  id: string;
  reason?: string;
  now?: Date;
  file?: string;
}) {
  if (!PROPOSAL_ID.test(id)) throw new ProposalBadInput(`not a proposal id: ${id}`);
  const cleanedReason = reason === undefined ? undefined : line(reason);
  if (cleanedReason !== undefined && (!cleanedReason || cleanedReason.length > MAX_REASON)) {
    throw new ProposalBadInput(`reason must be one line of 1 to ${MAX_REASON} characters`);
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return withLock(`${file}.lock`, () => {
    const p = foldProposals(readProposalEvents(file)).find((item) => item.id === id);
    if (!p) throw new ProposalRefused(`proposal ${id} not found`);
    if (p.status === 'dismissed') throw new ProposalRefused(`proposal ${id} is already dismissed`);
    if (p.status === 'filed') throw new ProposalRefused(`proposal ${id} is already filed${p.url ? `: ${p.url}` : ''}`);
    const at = now.toISOString();
    appendEvents(file, [{ event: 'proposal.dismissed', id: p.id, fingerprint: p.fingerprint, ...(cleanedReason !== undefined ? { reason: cleanedReason } : {}), at }]);
    return { id: p.id, fingerprint: p.fingerprint, status: 'dismissed' as const, ...(cleanedReason !== undefined ? { reason: cleanedReason } : {}), at };
  }, LOCK_WAIT_MS);
}

// Extracts an issue number from a provider URL when the repository provider's parser does not recognize the issue tracker's URL.
function parseIssueNumber(provider: string, url: string): number | null {
  let match: RegExpExecArray | null = null;
  if (provider === 'gitlab' || provider === 'gitea' || provider === 'forgejo' || provider === 'github') {
    match = /\/issues\/([1-9]\d*)(?:[/?#]|$)/.exec(url);
  } else if (provider === 'azure') {
    match = /\/_workitems\/edit\/([1-9]\d*)(?:[/?#]|$)/.exec(url);
  } else if (provider === 'linear' || provider === 'jira') {
    match = /\/(?:issue|browse)\/[A-Za-z][A-Za-z0-9_]*-([1-9]\d*)(?:[/?#]|$)/.exec(url);
  }
  const n = match ? Number(match[1]) : Number.NaN;
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

// Files an open proposal as a tracker issue through its repository's configured IssueProvider and records proposal.filed.
export function fileProposal({
  id,
  gh = standalone(),
  now = new Date(),
  file = proposalsFile(),
}: {
  id: string;
  gh?: Run | Partial<Record<Hosted, Run>>;
  now?: Date;
  file?: string;
}) {
  if (!PROPOSAL_ID.test(id)) throw new ProposalBadInput(`not a proposal id: ${id}`);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return withLock(`${file}.lock`, () => {
    const p = foldProposals(readProposalEvents(file)).find((item) => item.id === id);
    if (!p) throw new ProposalRefused(`proposal ${id} not found`);
    if (p.status === 'filed') throw new ProposalRefused(`proposal ${id} is already filed${p.url ? `: ${p.url}` : ''}`);
    if (p.status === 'dismissed') throw new ProposalRefused(`proposal ${id} was dismissed`);
    const body = p.removal
      ? `${p.body}\n\nRemoval: each issue this closes, or whose Done when items it drops, needs the owner's \`cl:removal-ok\` first.`
      : p.body;
    const providers = resolveConfig({ project: null, repo: p.repo }).providers;
    const { repository, issues } = hosted(providers, gh);
    const url = issues.create(p.repo, p.title, [], body).trim();
    if (!url) throw new Error('issue provider returned no issue URL');
    const parsed = repository.parseWebUrl(url);
    const issue = parsed?.kind === 'issue' ? parsed.number : parseIssueNumber(providers.issues, url);
    const at = now.toISOString();
    appendEvents(file, [{ event: 'proposal.filed', id: p.id, fingerprint: p.fingerprint, repo: p.repo, issue, url, at }]);
    return { id: p.id, fingerprint: p.fingerprint, repo: p.repo, issue, url, status: 'filed' as const, at };
  }, LOCK_WAIT_MS);
}

// Issue text reaches the terminal: JSON escapes C0 controls, this DEL, C1 controls and bidirectional marks.
const printableJson = (value: unknown) => JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

function runCli(argv: string[], print: (s: string) => void): number {
  const usage = 'usage: node watcher/proposals.mts list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog|kaizen|maintain] [--json] | file <id> [--json] | dismiss <id> [--reason <text>] [--json]';
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        status: { type: 'string' },
        repo: { type: 'string' },
        origin: { type: 'string' },
        reason: { type: 'string' },
        json: { type: 'boolean' },
      },
    });
  } catch (e) {
    throw new ProposalBadInput(`${firstLine(e)}; ${usage}`);
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const json = values.json === true;

  if (command === 'list' && rest.length === 0 && values.reason === undefined) {
    const status = values.status ?? 'open';
    if (status !== 'all' && !(STATUSES as readonly string[]).includes(status)) {
      throw new ProposalBadInput(`--status must be one of ${STATUSES.join(', ')}, all`);
    }
    if (values.repo !== undefined && !REPO_NAME.test(values.repo)) {
      throw new ProposalBadInput(`not a repository as owner/repo: ${values.repo}`);
    }
    if (values.origin !== undefined && !(ORIGINS as readonly string[]).includes(values.origin)) {
      throw new ProposalBadInput(`--origin must be one of ${ORIGINS.join(', ')}`);
    }
    const proposals = listProposals({
      status: status as ProposalStatus | 'all',
      ...(values.repo !== undefined ? { repo: values.repo } : {}),
      ...(values.origin !== undefined ? { origin: values.origin as ProposalOrigin } : {}),
    });
    if (json) {
      print(printableJson({ proposals }));
      return 0;
    }
    if (!proposals.length) {
      print('no proposals');
      return 0;
    }
    for (const p of proposals) {
      const ref = p.status === 'filed' && p.issue ? ` (#${p.issue})` : '';
      print(`${p.id}  ${p.status}  ${p.origin}  ${escaped(p.repo)}  ${escaped(p.title)}${ref}`);
    }
    return 0;
  }

  if (command === 'file' && rest.length === 1 && values.status === undefined && values.repo === undefined && values.origin === undefined && values.reason === undefined) {
    const result = fileProposal({ id: rest[0] ?? '' });
    if (json) print(printableJson(result));
    else print(`${result.id} filed: ${result.issue !== null ? `${result.repo}#${result.issue} ` : ''}${escaped(result.url)}`);
    return 0;
  }

  if (command === 'dismiss' && rest.length === 1 && values.status === undefined && values.repo === undefined && values.origin === undefined) {
    const result = dismissProposal({ id: rest[0] ?? '', ...(values.reason !== undefined ? { reason: values.reason } : {}) });
    if (json) print(printableJson(result));
    else print(`${result.id} dismissed`);
    return 0;
  }

  throw new ProposalBadInput(usage);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), console.log);
  } catch (e) {
    console.error(escaped(firstLine(e)));
    process.exitCode = e instanceof ProposalBadInput ? 2 : 1;
  }
}
