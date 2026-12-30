// The watcher log (watcher.log in the watcher's state folder): its levels, its lines and the starts it holds, each with its reason class.

import { copyFileSync, readdirSync, readFileSync, statSync, truncateSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

// The log levels from the least to the most lines; watch.logLevel and the watcher's start take one of them.
export const LEVELS = ['off', 'error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LEVELS)[number];
// The level of a line.
export type Level = Exclude<LogLevel, 'off'>;
// Whether the log at threshold writes a line at level.
const writes = (threshold: LogLevel, level: Level) => LEVELS.indexOf(level) <= LEVELS.indexOf(threshold);

// A watcher log line: its time, its level and its text.
const LINE = /^(\d{4}-\d\d-\d\dT\S+) (error|warn|info|debug) (.*)$/;
// A line's text: the key of what it is about, before its first colon, and what it says of it.
const KEYED = /^([^:]+): (.*)$/;
// The task (owner/repo#n, org/project/repo#n or group/team/project#n) or repository a key names: its first repo word, as in owner/repo#n, queue owner/repo#n, owner/repo main.
const REF = /(?:^|\s)([A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+){1,20}(?:#\d+)?)(?=\s|$)/;

// A log line's time, level, text, key and what it says; null for a line without a time or a level, such as the output of a crash.
export function parsed(line: string): { at: string; level: Level; text: string; key: string; said: string } | null {
  const [, at = '', level = '', text = ''] = LINE.exec(line) ?? [];
  if (!level || Number.isNaN(Date.parse(at))) return null;
  const [, key = '', said = ''] = KEYED.exec(text) ?? [];
  return { at, level: level as Level, text, key, said };
}

// The reason classes of a held start, matched in order on the reason the watcher logs; any other is other. A room line held by the
// ceiling, memory, cpu, load or disk leads with that term (load: ...); one held by usage names each candidate's limit before its binding
// term (host: claude opus: limit 4, full; usage-5h: ...). The match starts after the last candidate's limit, whose decision holds the
// start, and leaves out the start the held one waits behind.
const REASONS: [string, RegExp][] = [
  ['blocked', /^blocked by /], ['starts after', /^starts after /], ['red branch', /^waits for the fix of /], ['rate limit', /rate limit|calls paused|GitHub budget/],
  ['conflict follow-up', /a conflict follow-up runs/], ['machine', /^(?:memory|cpu|load|disk): |^.*machine incident/],
  ['usage', /; (?:usage-[\w-]+|model-window|account): |usage room/], ['worker cap', /^.*worker cap|^ceiling: /], ['limit', /max\w+|limit/],
];
// The leads of a held start's text, tried in order, and the reason after one; a red default branch's fix that waits for an earlier one has
// no colon. The reason has its own pattern, so a text that repeats a lead is not read again from each.
const HELD = [
  /^(?:(?:follow-up |fix |due, |wait: no valid verdicts at \w+: .+?, review follow-up )?held|not picked|red at \w+(?: \(.*?\))?, merges held, the fix waits): /,
  /^red at \w+(?: \(.*?\))?, merges held, the fix (?=waits for the fix of )/,
];
const REASON = /^(.+?)(?:, behind [^,]+)?$/;

// Follows the holds of a log's lines in their order: a held start counts once until its class changes or another line about it ends
// the hold. Given a line's key and text, it returns the class and reason of a held line that starts a hold, null for a held line that
// repeats its class, and undefined for any other line.
function holdTracker() {
  const last = new Map<string, string>();
  return (key: string, said: string): { kind: string; reason: string } | null | undefined => {
    const held = heldOf(said);
    if (held === undefined) {
      last.delete(key);
      return undefined;
    }
    if (last.get(key) === held.kind) return null;
    last.set(key, held.kind);
    return held;
  };
}

// A project's work mode says what it starts, so a line about it holds no start back; nor does a trigger with nothing due, which logs no wait
// for a ready issue (trigger-runner.mts).
const WORK_MODE = /in work mode (?:off|maintain)/;
// Nor does a line about a repository that is not watched, where nothing is meant to start.
const UNWATCHED = /\bis not watched\b/;
// The reason class and reason of a held start's text; undefined for any other text.
function heldOf(said: string): { kind: string; reason: string } | undefined {
  const [reason] = HELD.flatMap((lead) => {
    const start = lead.exec(said)?.[0];
    return (start !== undefined && REASON.exec(said.slice(start.length))?.[1]) || [];
  });
  if (reason === undefined || WORK_MODE.test(reason) || UNWATCHED.test(reason)) return undefined;
  const decided = reason.replace(/^.*: limit \d+/, '');
  return { kind: REASONS.find(([, re]) => re.test(decided))?.[0] ?? 'other', reason };
}

// A log line: its time, its level and its text, which the caller escaped.
export const stamp = (level: Level, text: string) => `${new Date().toISOString()} ${level} ${text}`;

// The log at threshold: each line goes to write when the threshold takes its level. An info line that repeats the class of a held
// start goes at debug (holdTracker), and every line but a debug one counts for the holds, as holds() reads them in a log at info.
// Returns the line, written or not.
export function logger(threshold: LogLevel, write: (line: string) => void) {
  const track = holdTracker();
  return (level: Level, text: string) => {
    if (level !== 'debug') {
      const [, key = '', said = ''] = KEYED.exec(text) ?? [];
      if (track(key, said) === null && level === 'info') level = 'debug';
    }
    const line = stamp(level, text);
    if (writes(threshold, level)) write(line);
    return line;
  };
}

// The held starts of the log text, in its order: when, the key, the reason class and the reason the watcher logged. The watcher logs a
// held start again each time its text changes, at level debug while its class stays (holdTracker), so the starts counted here are the
// same at levels info and debug.
export function holds(text: string): { at: string; key: string; kind: string; reason: string }[] {
  const track = holdTracker();
  const found: { at: string; key: string; kind: string; reason: string }[] = [];
  for (const line of text.split('\n')) {
    const p = parsed(line);
    const held = p && track(p.key, p.said);
    if (held) found.push({ at: p.at, key: p.key, ...held });
  }
  return found;
}

// The log text's lines since the given time, at level or above it, the last n of them: each with its time, level, the task or
// repository its key names (null for none), its text and, for a held start, its reason class (holds). A line without a time is left out.
export function logLines(text: string, { since, level, n }: { since: string | null; level: Level; n: number }) {
  const out: { time: string; level: Level; ref: string | null; text: string; reason?: string }[] = [];
  for (const line of text.split('\n')) {
    const p = parsed(line);
    if (!p || (since !== null && Date.parse(p.at) < Date.parse(since)) || !writes(level, p.level)) continue;
    const held = heldOf(p.said);
    out.push({ time: p.at, level: p.level, ref: REF.exec(p.key)?.[1] ?? null, text: p.text, ...(held ? { reason: held.kind } : {}) });
  }
  return out.slice(Math.max(0, out.length - n));
}

// A part of the log that rotate() moved aside: watcher.log.<the time of the move>, whose name orders as that time.
const PART = /^watcher\.log\.(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)$/;
// The time a part's name holds.
const movedAt = (name: string) => (PART.exec(name)?.[1] ?? '').replace(/T(\d\d)-(\d\d)-(\d\d)-/, 'T$1:$2:$3.');
const parts = (dir: string) => {
  try { return readdirSync(dir).filter((n) => PART.test(n)).sort(); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
};
// Moves watcher.log in dir to a part once it holds more than max bytes. The watcher and its supervisor keep writing through the file
// they opened, so it is copied and emptied, not renamed.
// shortcut: a line written between the copy and the truncate is lost; rename and reopen the output in the supervisor if that bites.
export function rotate(dir: string, max = 10 * 2 ** 20, now = new Date()) {
  const file = join(dir, 'watcher.log');
  if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) <= max) return;
  copyFileSync(file, join(dir, `watcher.log.${now.toISOString().replace(/[:.]/g, '-')}`));
  truncateSync(file);
}
// The log's text in time order, its parts then watcher.log, those moved before since (an ISO time) left out but the newest of them:
// they hold only older lines, and that one the lines just before since, such as the start of a run or a hold that goes on. A missing
// file reads as empty.
export function readLog(dir: string, since: string | null = null) {
  const all = parts(dir);
  const first = since === null ? 0 : Math.max(0, all.findIndex((n) => movedAt(n) >= since) - 1);
  const names = [...(since !== null && all.every((n) => movedAt(n) < since) ? all.slice(-1) : all.slice(first)), 'watcher.log'];
  return names.map((n) => {
    try { return readFileSync(join(dir, n), 'utf8'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw e;
    }
  }).join('');
}
// Deletes the parts in dir moved before the cutoff (an ISO time): every line they hold is older. Returns the names deleted.
export function dropParts(dir: string, cutoff: string) {
  const old = parts(dir).filter((n) => movedAt(n) < cutoff);
  for (const n of old) unlinkSync(join(dir, n));
  return old;
}
