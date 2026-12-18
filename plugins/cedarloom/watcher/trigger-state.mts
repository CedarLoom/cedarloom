// The flow triggers' state (docs/watcher/index.md#start-and-stop): per repository and trigger, the cursor of the events read so far and
// each event key (dedupKey) a run started for, in $XDG_STATE_HOME/cedarloom/watcher/triggers.json. Every change is a read, change and
// write under triggers.json.lock, written to a new file renamed over the old one, so a reader never sees half a file.
//
// startTriggered pairs a key with its run's run.started: under the lock it marks the key starting with the run id, has the caller
// append run.started, then marks it started and moves the cursor in one write. A key marked either way starts no second run; a key
// left starting by a crash counts as started once its run's journal holds run.started, and starts anew when it does not, as its run
// never started.
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEDUP_KEY, readJournal, reduceRun, TRIGGER_NAME, validateRunId } from '../core/journal.mts';
import { withLock } from '../core/lock.mts';
import { REPO_NAME } from '../core/registry.mts';
import { stateFolder } from '../core/state.mts';

// A cursor: where a trigger's reading of its events got to, in the form its event source gives (a time, an event id).
export const CURSOR = /^[\x21-\x7e]{1,256}$/;
// The started keys kept per trigger, the newest first; its cursor keeps an older event from being read again.
export const MAX_SEEN = 1000;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const LOCK_WAIT_MS = 10_000;

type Seen = { runId: string; at: string; state: 'starting' | 'started' };
type Entry = { cursor: string | null; seen: Record<string, Seen> };
type TriggerFile = { repos: Record<string, Record<string, Entry>> };
type Options = { env?: NodeJS.ProcessEnv | undefined; at?: string | undefined };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const folder = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'watcher');
export const triggerStateFile = (env: NodeJS.ProcessEnv = process.env) => join(folder(env), 'triggers.json');
// GitHub's names ignore case, so a repository's state is under its name in lowercase.
const repoKey = (repo: string) => repo.toLowerCase();

function check(repo: string, trigger: string): void {
  if (!REPO_NAME.test(repo)) throw new Error(`trigger state: ${repo}: not a repository as owner/repo`);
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
  for (const [repo, triggers] of Object.entries(parsed['repos'])) {
    if (!REPO_NAME.test(repo) || repo !== repoKey(repo) || !isObject(triggers)) throw bad();
    for (const [trigger, entry] of Object.entries(triggers)) {
      if (!TRIGGER_NAME.test(trigger) || !isObject(entry) || !isObject(entry['seen'])) throw bad();
      if (entry['cursor'] !== null && !(typeof entry['cursor'] === 'string' && CURSOR.test(entry['cursor']))) throw bad();
      for (const [key, seen] of Object.entries(entry['seen'])) {
        if (!DEDUP_KEY.test(key) || !isObject(seen) || typeof seen['runId'] !== 'string' || typeof seen['at'] !== 'string' || (seen['state'] !== 'starting' && seen['state'] !== 'started')) throw bad();
        validateRunId(seen['runId']);
      }
    }
  }
  return parsed as TriggerFile;
}

function write(file: string, state: TriggerFile): void {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// Runs fn on the state under the lock; what fn returns as next is written.
function edit<T>(env: NodeJS.ProcessEnv, fn: (state: TriggerFile) => T): T {
  mkdirSync(folder(env), { recursive: true, mode: 0o700 });
  const file = triggerStateFile(env);
  return withLock(`${file}.lock`, () => fn(read(file)), LOCK_WAIT_MS);
}

const entryOf = (state: TriggerFile, repo: string, trigger: string): Entry => {
  const triggers = (state.repos[repoKey(repo)] ??= {});
  return (triggers[trigger] ??= { cursor: null, seen: {} });
};

// Keeps the MAX_SEEN newest started keys; a starting one stays until its run is settled.
function prune(entry: Entry): void {
  const started = Object.entries(entry.seen).filter(([, s]) => s.state === 'started').sort(([, a], [, b]) => b.at.localeCompare(a.at));
  for (const [key] of started.slice(MAX_SEEN)) delete entry.seen[key];
}

// Whether runId's journal holds a run.started for this repository, trigger and key; false for a run without a journal.
function startedFor(runId: string, repo: string, trigger: string, dedupKey: string, env: NodeJS.ProcessEnv): boolean {
  const run = reduceRun(runId, readJournal(runId, { env }).events);
  return run.startedAt !== null && repoKey(run.repo ?? '') === repoKey(repo) && run.trigger === trigger && run.dedupKey === dedupKey;
}

// The cursor of a repository's trigger, null before its first.
export function triggerCursor(repo: string, trigger: string, opts: Options = {}): string | null {
  check(repo, trigger);
  return read(triggerStateFile(opts.env ?? process.env)).repos[repoKey(repo)]?.[trigger]?.cursor ?? null;
}

// Moves a trigger's cursor past events that start no run.
export function advanceCursor(repo: string, trigger: string, cursor: string, opts: Options = {}): void {
  check(repo, trigger);
  if (!CURSOR.test(cursor)) throw new Error(`trigger state: cursor ${cursor}: 1 to 256 printable ASCII characters without a space`);
  const env = opts.env ?? process.env;
  edit(env, (state) => {
    entryOf(state, repo, trigger).cursor = cursor;
    write(triggerStateFile(env), state);
  });
}

// Starts the run of a trigger's event once: start(runId) appends the run's run.started, with this repository, trigger and dedupKey, as
// its first write, and a start that wrote none throws. A key already started, or left starting with its run's run.started written,
// starts nothing and gives that run's id; the cursor stays, for the caller to move with advanceCursor. A start that throws leaves the
// key starting and the cursor where it was; the error goes to the caller.
export function startTriggered(
  { repo, trigger, dedupKey, cursor, runId }: { repo: string; trigger: string; dedupKey: string; cursor: string; runId: string },
  start: (runId: string) => void,
  opts: Options = {},
): { started: boolean; runId: string } {
  check(repo, trigger);
  if (!DEDUP_KEY.test(dedupKey)) throw new Error(`trigger state: dedupKey ${dedupKey}: 1 to 256 printable ASCII characters without a space`);
  if (!CURSOR.test(cursor)) throw new Error(`trigger state: cursor ${cursor}: 1 to 256 printable ASCII characters without a space`);
  validateRunId(runId);
  const env = opts.env ?? process.env;
  const file = triggerStateFile(env);
  return edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    const prior = entry.seen[dedupKey];
    if (prior && (prior.state === 'started' || startedFor(prior.runId, repo, trigger, dedupKey, env))) {
      if (prior.state === 'starting') {
        entry.seen[dedupKey] = { ...prior, state: 'started' };
        write(file, state);
      }
      return { started: false, runId: prior.runId };
    }
    const at = opts.at ?? new Date().toISOString();
    entry.seen[dedupKey] = { runId, at, state: 'starting' };
    write(file, state);
    start(runId);
    if (!startedFor(runId, repo, trigger, dedupKey, env)) throw new Error(`trigger state: run ${runId} holds no run.started for ${repo} ${trigger} ${dedupKey}`);
    entry.seen[dedupKey] = { runId, at, state: 'started' };
    entry.cursor = cursor;
    prune(entry);
    write(file, state);
    return { started: true, runId };
  });
}
