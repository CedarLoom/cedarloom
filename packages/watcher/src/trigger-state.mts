// The flow triggers' state: per source (a repository, or an outside tracker providers.issueMap maps to one, each with its own cursor)
// and trigger, the cursor of the events read so far, each event key (dedupKey) a run started
// for and the default branch head at its last start where its caller gave one, in $XDG_STATE_HOME/cedarloom/watcher/triggers.json.
// Every change is a read, change and write under triggers.json.lock, written to a new file renamed over the old one, so a reader never
// sees half a file.
//
// startTriggered pairs a key with its run's run.started: under the lock it marks the key starting with the run id, has the caller
// append run.started, then marks it started and moves the cursor in one write. A key marked either way starts no second run; a key
// left starting by a failed start or a crash counts as started once its run's journal holds run.started, and starts anew when it does
// not, as its run never started. Until then the trigger's cursor stays where it is: another key's start throws, so the caller reads
// that event again from the cursor and retries it first, or moves past it with advanceCursor naming its key, which drops it. The caller
// passes cursors in the order of its events.
import { constants, closeSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { DEDUP_KEY, readJournal, reduceRun, validateRunId } from '@cedarloom/flow/journal';
import { TRIGGER_NAME } from '@cedarloom/shared/run-files';
import { TRACKER_KEY } from '@cedarloom/contracts/names';
import { stateFolder } from '@cedarloom/shared/state';
import { edited, writeJson } from './common.mts';

// A cursor: where a trigger's reading of its events got to, in the form its event source gives (a time, an event id).
const CURSOR = /^[\x21-\x7e]{1,256}$/;
// The event a cursor was read for, as the trigger event catalog names it.
const EVENT = /^[a-z]+(?:\.[a-z]+(?:-[a-z]+)*)?$/;
// The started keys kept per trigger, the newest first; its cursor keeps an older event from being read again.
const MAX_SEEN = 1000;
const MAX_FILE_BYTES = 16 * 1024 * 1024;

// passed: an event its trigger's precheck skipped, which no run starts and a later read passes as it does a started one.
// marked: an event (its trigger event and time) of issue n, which held the outside line when last read at at: the cursor passes it, and
// it is judged again once the issue changed (markedDue).
type Marked = { runId: null; at: string; state: 'marked'; event: string; n: number; on: string };
type Seen = { runId: string; at: string; state: 'starting' | 'started' } | { runId: null; at: string; state: 'passed' } | Marked;
// event: the trigger's event its cursor was read for; none for an entry no cursor of an event was written to. last: the default branch
// head and the time at its last start that gave a head.
type Last = { head: string; at: string };
type Entry = { cursor: string | null; event?: string; seen: Record<string, Seen>; last?: Last };
type TriggerFile = { repos: Record<string, Record<string, Entry>> };
type Options = { env?: NodeJS.ProcessEnv | undefined; at?: string | undefined };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
// A map with no prototype, so a key such as __proto__ or constructor is only ever its own entry.
const dict = <T,>(from: Record<string, T> = {}): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, from);
const folder = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'watcher');
export const triggerStateFile = (env: NodeJS.ProcessEnv = process.env) => join(folder(env), 'triggers.json');
// GitHub's names ignore case, so a repository's state is under its name in lowercase.
const repoKey = (repo: string) => repo.toLowerCase();

function check(repo: string, trigger: string): void {
  if (!TRACKER_KEY.test(repo)) throw new Error(`trigger state: ${repo}: not a repository as owner/repo, or an outside tracker's key`);
  if (!TRIGGER_NAME.test(trigger)) throw new Error(`trigger state: ${trigger}: not a trigger name`);
}

// The file's state; none when it does not exist. Anything but a plain file of the expected form throws: no trigger fires on a state it
// cannot trust.
function read(file: string): TriggerFile {
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0)); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { repos: {} };
    throw e;
  }
  const buf = Buffer.alloc(MAX_FILE_BYTES + 1);
  let size = 0;
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a plain file`);
    for (let n; size < buf.length && (n = readSync(fd, buf, size, buf.length - size, null)) > 0;) size += n;
  } finally { closeSync(fd); }
  if (size > MAX_FILE_BYTES) throw new Error(`${file}: exceeds ${MAX_FILE_BYTES} bytes`);
  const parsed: unknown = JSON.parse(buf.toString('utf8', 0, size));
  const bad = () => new Error(`${file}: not a trigger state file`);
  if (!isObject(parsed) || !isObject(parsed['repos'])) throw bad();
  const repos = dict<Record<string, Entry>>();
  for (const [repo, triggers] of Object.entries(parsed['repos'])) {
    if (!TRACKER_KEY.test(repo) || repo !== repoKey(repo) || !isObject(triggers)) throw bad();
    repos[repo] = dict();
    for (const [trigger, entry] of Object.entries(triggers)) {
      if (!TRIGGER_NAME.test(trigger) || !isObject(entry) || !isObject(entry['seen'])) throw bad();
      if (entry['cursor'] !== null && !(typeof entry['cursor'] === 'string' && CURSOR.test(entry['cursor']))) throw bad();
      if (entry['event'] !== undefined && !(typeof entry['event'] === 'string' && EVENT.test(entry['event']))) throw bad();
      const last = entry['last'];
      if (last !== undefined && !(isObject(last) && typeof last['head'] === 'string' && CURSOR.test(last['head']) && typeof last['at'] === 'string' && !Number.isNaN(Date.parse(last['at'])))) throw bad();
      for (const [key, seen] of Object.entries(entry['seen'])) {
        if (!DEDUP_KEY.test(key) || !isObject(seen) || typeof seen['at'] !== 'string') throw bad();
        if (seen['state'] === 'passed') { if (seen['runId'] !== null) throw bad(); continue; }
        if (seen['state'] === 'marked') {
          if (seen['runId'] !== null || typeof seen['event'] !== 'string' || !EVENT.test(seen['event']) || !Number.isSafeInteger(seen['n']) || [seen['at'], seen['on']].some((t) => typeof t !== 'string' || Number.isNaN(Date.parse(t)))) throw bad();
          continue;
        }
        if (typeof seen['runId'] !== 'string' || (seen['state'] !== 'starting' && seen['state'] !== 'started')) throw bad();
        validateRunId(seen['runId']);
      }
      repos[repo][trigger] = { cursor: entry['cursor'], ...(entry['event'] === undefined ? {} : { event: entry['event'] }), seen: dict(entry['seen'] as Record<string, Seen>), ...(last === undefined ? {} : { last: { head: last['head'] as string, at: last['at'] as string } }) };
    }
  }
  return { repos };
}

// Writes the whole state, refused over MAX_FILE_BYTES, which read would refuse, so the file before it stays.
function write(file: string, state: TriggerFile): void {
  const size = Buffer.byteLength(`${JSON.stringify(state, null, 2)}\n`);
  if (size > MAX_FILE_BYTES) throw new Error(`${file}: the trigger state would exceed ${MAX_FILE_BYTES} bytes`);
  writeJson(file, state);
}

// Runs fn on the state under the lock.
function edit<T>(env: NodeJS.ProcessEnv, fn: (state: TriggerFile) => T): T {
  mkdirSync(folder(env), { recursive: true, mode: 0o700 });
  const file = triggerStateFile(env);
  return edited(file, () => fn(read(file)));
}

const entryOf = (state: TriggerFile, repo: string, trigger: string): Entry => {
  const triggers = (state.repos[repoKey(repo)] ??= dict());
  return (triggers[trigger] ??= { cursor: null, seen: dict() });
};

// Keeps the MAX_SEEN newest started or passed keys; a starting one stays until its run is settled, a marked one until its issue is released.
function prune(entry: Entry): void {
  const started = Object.entries(entry.seen).filter(([, s]) => s.state !== 'starting' && s.state !== 'marked').sort(([, a], [, b]) => b.at.localeCompare(a.at));
  for (const [key] of started.slice(MAX_SEEN)) delete entry.seen[key];
}

// Whether runId's journal holds a run.started for this repository, trigger and key; false for a run without a journal.
function startedFor(runId: string, repo: string, trigger: string, dedupKey: string, env: NodeJS.ProcessEnv): boolean {
  const run = reduceRun(runId, readJournal(runId, { env }).events);
  return run.startedAt !== null && repoKey(run.tracker ?? run.repo ?? '') === repoKey(repo) && run.trigger === trigger && run.dedupKey === dedupKey;
}

// Settles the keys of entry left starting, but for except: each whose run wrote run.started is started. One whose run did not throws,
// as the cursor must not move past its event before it starts, unless it is drop: the caller moves past that event.
function settle(entry: Entry, repo: string, trigger: string, env: NodeJS.ProcessEnv, { except, drop }: { except?: string; drop?: string | undefined }): void {
  for (const [key, seen] of Object.entries(entry.seen)) {
    if (seen.state !== 'starting' || key === except) continue;
    if (startedFor(seen.runId, repo, trigger, key, env)) entry.seen[key] = { ...seen, state: 'started' };
    else if (key === drop) delete entry.seen[key];
    else throw new Error(`trigger state: ${repo} ${trigger}: the event ${key} has not started yet; start it, or move the cursor past it naming its key`);
  }
}

// The cursor of a repository's trigger for event, null before its first and where it was read for another event: a trigger whose
// event changed starts as one seen the first time.
export function triggerCursor(repo: string, trigger: string, event: string, opts: Options = {}): string | null {
  check(repo, trigger);
  const entry = read(triggerStateFile(opts.env ?? process.env)).repos[repoKey(repo)]?.[trigger];
  return entry?.event === event ? entry.cursor : null;
}

// The default branch head and the time at a repository's trigger's last start that gave a head, or null.
export function lastStart(repo: string, trigger: string, opts: Options = {}): Last | null {
  check(repo, trigger);
  return read(triggerStateFile(opts.env ?? process.env)).repos[repoKey(repo)]?.[trigger]?.last ?? null;
}

// Moves a trigger's cursor for event past events that start no run. drop: the key of an event left starting without its run.started that the
// caller gives up; any other such key throws.
export function advanceCursor(repo: string, trigger: string, event: string, cursor: string, opts: Options & { drop?: string } = {}): void {
  check(repo, trigger);
  if (!CURSOR.test(cursor)) throw new Error(`trigger state: cursor ${cursor}: 1 to 256 printable ASCII characters without a space`);
  const env = opts.env ?? process.env;
  edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    settle(entry, repo, trigger, env, { drop: opts.drop });
    entry.cursor = cursor;
    entry.event = event;
    write(triggerStateFile(env), state);
  });
}

// The keys of a repository's trigger a read passes: marked started or passed, or left starting with their run's run.started written.
export function startedKeys(repo: string, trigger: string, opts: Options = {}): Set<string> {
  check(repo, trigger);
  const env = opts.env ?? process.env;
  const seen = read(triggerStateFile(env)).repos[repoKey(repo)]?.[trigger]?.seen ?? {};
  return new Set(Object.entries(seen).filter(([key, s]) => s.state === 'started' || s.state === 'passed' || (s.state === 'starting' && startedFor(s.runId, repo, trigger, key, env))).map(([key]) => key));
}

// Drops key of a repository's trigger where its start left it starting without its run's run.started, as a start that threw does, so
// it holds back no other key, or where it is marked; the cursor stays. A key whose run started stays.
export function dropUnstarted(repo: string, trigger: string, key: string, opts: Options = {}): void {
  check(repo, trigger);
  const env = opts.env ?? process.env;
  edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    const seen = entry.seen[key];
    if (seen?.state !== 'marked' && (seen?.state !== 'starting' || startedFor(seen.runId, repo, trigger, key, env))) return;
    delete entry.seen[key];
    write(triggerStateFile(env), state);
  });
}

// Drops the keys of a repository's trigger left starting without their run's run.started but those in given, the events the caller read
// again, and returns them: a start that threw of an event no read gives again (a due time or a head a later one replaced, a manual run)
// would hold back every other key. A start holds the lock until its run.started is written, so a key left starting here is no start
// under way.
export function dropUnread(repo: string, trigger: string, given: ReadonlySet<string>, opts: Options = {}): string[] {
  check(repo, trigger);
  const env = opts.env ?? process.env;
  // Read first without the lock: most polls have nothing to drop.
  const seen = read(triggerStateFile(env)).repos[repoKey(repo)]?.[trigger]?.seen ?? {};
  if (!Object.entries(seen).some(([key, s]) => s.state === 'starting' && !given.has(key))) return [];
  return edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    const dropped = Object.entries(entry.seen).filter(([key, s]) => s.state === 'starting' && !given.has(key) && !startedFor(s.runId, repo, trigger, key, env)).map(([key]) => key);
    for (const key of dropped) delete entry.seen[key];
    if (dropped.length) write(triggerStateFile(env), state);
    return dropped;
  });
}

// Marks key of a repository's trigger passed: an event its precheck skipped, so a later read of it passes it, as a started one; a key
// that started or passed stays as it is.
export function passEvent(repo: string, trigger: string, key: string, opts: Options = {}): void {
  check(repo, trigger);
  if (!DEDUP_KEY.test(key)) throw new Error(`trigger state: dedupKey ${key}: 1 to 256 printable ASCII characters without a space`);
  const env = opts.env ?? process.env;
  edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    if (entry.seen[key] && entry.seen[key].state !== 'marked') return;
    entry.seen[key] = { runId: null, at: opts.at ?? new Date().toISOString(), state: 'passed' };
    prune(entry);
    write(triggerStateFile(env), state);
  });
}

// Marks key of a repository's trigger as an event of an issue that holds the outside line, read at at.
export function markEvent(repo: string, trigger: string, key: string, marked: Pick<Marked, 'event' | 'n' | 'on'>, at: Date, opts: Options = {}): void {
  check(repo, trigger);
  if (!DEDUP_KEY.test(key)) throw new Error(`trigger state: dedupKey ${key}: 1 to 256 printable ASCII characters without a space`);
  const env = opts.env ?? process.env;
  edit(env, (state) => {
    entryOf(state, repo, trigger).seen[key] = { runId: null, at: at.toISOString(), state: 'marked', ...marked };
    write(triggerStateFile(env), state);
  });
}

// How far before their last read the marked issues' changes are asked for, as the host's clock may be behind this one's.
const SKEW_MS = 5 * 60_000;
// The marked events of a repository's trigger for event whose issues changed since they were last read, to judge again; the others count as
// read now. changed: the numbers of the issues changed since a time, null where more changed than it lists. An event marked for
// another trigger event is dropped, as its cursor is.
export function markedDue(repo: string, trigger: string, event: string, changed: (since: string) => number[] | null, now: Date, opts: Options = {}): { key: string; n: number; on: string }[] {
  check(repo, trigger);
  const env = opts.env ?? process.env;
  const marks = (entry: Entry | undefined) => Object.entries(entry?.seen ?? {}).flatMap(([key, s]) => (s.state === 'marked' ? [{ key, ...s }] : []));
  // Read first without the lock: most triggers have none.
  const before = marks(read(triggerStateFile(env)).repos[repoKey(repo)]?.[trigger]);
  if (!before.length) return [];
  const mine = before.filter((m) => m.event === event);
  const numbers = mine.length ? changed(new Date(Math.min(...mine.map((m) => Date.parse(m.at))) - SKEW_MS).toISOString()) : [];
  const due = mine.filter((m) => numbers === null || numbers.includes(m.n));
  edit(env, (state) => {
    const { seen } = entryOf(state, repo, trigger);
    for (const m of before) {
      if (seen[m.key]?.state !== 'marked') continue;
      if (m.event !== event) delete seen[m.key];
      else if (!due.includes(m)) seen[m.key]!.at = now.toISOString();
    }
    write(triggerStateFile(env), state);
  });
  return due.map(({ key, n, on }) => ({ key, n, on }));
}

// Starts the run of a trigger's event once: start(runId) appends the run's run.started, with this repository, trigger and dedupKey, as
// its first write, and a start that wrote none throws. A key already started, or left starting with its run's run.started written,
// starts nothing and gives that run's id; the cursor stays, for the caller to move with advanceCursor. A start that throws leaves the
// key starting, or marked where it was, and the cursor where it was; the error goes to the caller. Another key left starting without its run.started throws,
// until it starts or advanceCursor moves past it.
export function startTriggered(
  { repo, trigger, event, dedupKey, cursor, runId, head }: { repo: string; trigger: string; event: string; dedupKey: string; cursor?: string | null | undefined; runId: string; head?: string | undefined },
  start: (runId: string) => void,
  opts: Options = {},
): { started: boolean; runId: string } {
  check(repo, trigger);
  if (!DEDUP_KEY.test(dedupKey)) throw new Error(`trigger state: dedupKey ${dedupKey}: 1 to 256 printable ASCII characters without a space`);
  if (cursor !== undefined && cursor !== null && !CURSOR.test(cursor)) throw new Error(`trigger state: cursor ${cursor}: 1 to 256 printable ASCII characters without a space`);
  if (head !== undefined && !CURSOR.test(head)) throw new Error(`trigger state: head ${head}: 1 to 256 printable ASCII characters without a space`);
  validateRunId(runId);
  const env = opts.env ?? process.env;
  const file = triggerStateFile(env);
  return edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    settle(entry, repo, trigger, env, { except: dedupKey });
    const prior = entry.seen[dedupKey];
    // A passed key starts nothing and has no run: its run id is empty.
    if (prior?.state === 'passed') return { started: false, runId: '' };
    if (prior && prior.state !== 'marked' && (prior.state === 'started' || startedFor(prior.runId, repo, trigger, dedupKey, env))) {
      if (prior.state === 'starting') {
        entry.seen[dedupKey] = { ...prior, state: 'started' };
        write(file, state);
      }
      return { started: false, runId: prior.runId };
    }
    const at = opts.at ?? new Date().toISOString();
    entry.seen[dedupKey] = { runId, at, state: 'starting' };
    write(file, state);
    try { start(runId); } catch (e) {
      // No read gives a marked event again, so its mark stays.
      if (prior?.state === 'marked' && !startedFor(runId, repo, trigger, dedupKey, env)) { entry.seen[dedupKey] = prior; write(file, state); }
      throw e;
    }
    if (!startedFor(runId, repo, trigger, dedupKey, env)) throw new Error(`trigger state: run ${runId} holds no run.started for ${repo} ${trigger} ${dedupKey}`);
    entry.seen[dedupKey] = { runId, at, state: 'started' };
    if (cursor !== undefined && cursor !== null) Object.assign(entry, { cursor, event });
    if (head !== undefined) entry.last = { head, at };
    prune(entry);
    write(file, state);
    return { started: true, runId };
  });
}
