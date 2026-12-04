// Usage: USAGE below. The command line the bot procedures run, so a run types no code: count (startRun, startWorker), read, write (update, append), decide, rebuild, flaky (noteFlaky) and unlock; each prints one JSON line.
// A project bot's state folder, <bot home>/state/, one for all the project's repositories: per pull request pr-<key>.json, per repository tip-<key>.json and red-main-<key>.json, then merge-log.md and the merge lock, which only merge.mjs takes; <file>.lock is a state file's write lock and <file>.lock-new-<token> a writer's folder before it takes it (change).
// <ref> is <owner>/<repo>#<n>, so equal numbers in two repositories never meet; <key> is its file name form, <owner>+<repo>+<n> in lower case, without +<n> for a repository's own files (+ is in no owner or repository name, and GitHub matches names without case).
// pr-<key>.json: version (one up with each write, from the time of its rebuild in milliseconds: change), repo, pr, owner (true for the owner's pull request, which no worker owns: merge.md, Without a state file), issue, branch, project (the bot's checkout of the repository), dispatches, reviewedHead, settled (the review threads that the review record of the reviewed head settled, Approval in review.md), threadsTaken ({ head, ids }: the head whose unsettled review threads a run took and those threads' ids, Threads in review.md), reviewUrl, riskClass, round, claim, trialBase, updatedAt (the bot's last update of the branch), mergeCommandAt, mergedAt, held (why it waits for the owner), rules (its automation ids, a one-time wake as { id, wakeAt }), clones (scratch clones, the newest last), runs, reruns (the ids of the runs red-runs.md reran as cancelled), handled ({ head, action }: the last head the bot judged and its verdict's next, or owner for an owner verdict it asked the owner to land, or skip for a head a rule left a draft for the owner, with reason naming that rule; a report, red-runs.md, also holds reported: ["<run id>/<attempt>"...]) and ownerAsk ({ item, head }: the Orca item of the owner's ask to land the pull request and the head it asked about).
// Each entry of dispatches and runs: { startedAt, head, role, resultFile, result }, head the head it started for, role builder for a build chat of the project bot or reviewer for a re-check run in runs, worker, reviewer or fixer for an Orca worker in dispatches, resultFile naming its result file (a fresh worker's in its worktree), result set once the bot read the result.
// tip-<key>.json: { version, sha, firstSeen, passed, wake }, the repository's default branch's tip, when the bot first saw it, the last tip whose watch passed, and wake true once a run armed the repository's wake for that tip (merge.mjs). red-main-<key>.json: { sha, report, pr }, the red tip, its report and the pull request the answered report named.
// answered.json: ["<file> <at>", "<ref> <at>" or "<ref> item-<item> <event id>"...], each owner answer the bot acted on, of a local question (approval.mjs queue), of the issue <ref> (approval.mjs answer) or the owner's yes on an Orca item to land the pull request <ref>, which merge.mjs spends. pending.json: ["<ref>"...], each issue whose answer a run took on, written before approval.mjs apply changes its labels. security.json: ["<owner/repo> <kind>-<number>-<action>"...], each security alert key (security.mjs) the bot acted on. auto-start.json: ["<ref> <sha256> labeled|declined <YYYY-MM-DD>"...], each issue the pick sweep labeled for an auto-start or declined, with the hash of its title and body then (approval.mjs cardHash) and the UTC day the precheck printed (bot-pick.md, Auto-start). declined.json: ["<ref> <sha256>"...], each issue a pick run declined, with the hash of the thread it read (thread.mjs). gate.json: { at, result, errors, lastError }, the pick precheck's last run, gate() below. kept.json: ["<prompt file>"...], each stalled run's prompt file a pick run keeps for the owner, as its issue carries cl:in-progress (bot-project.md, Pick); it holds its slot until its issue is pickable again (precheck.mjs pickSweep) or the owner deletes its prompt file. red-main-claims.json: ["<owner/repo> <sha>"...], each red default branch tip a catch-up run claimed before it reports that tip. flaky-<key>.json: { tests: [{ test, firstSeen, count }] }, a repository's flaky list (red-runs.md), noteFlaky() below. claim-<key>-<head>: the folder a review claim makes. merge-claim-<key>-<head>: the folder a merge run makes before it merges that head, live for MERGE_CLAIM_LIMIT. review-claim-<key>-<head>: the folder the review and review_comment event precheck makes (catch-up.mjs), live for stallMinutes. counts-<day>.json: count() below. probe-<day>.json and failed-<day>.json: the catch-up run's daily probe and reported precheck failure. maintain-<key>.json: a repository's maintain decisions, decide() below.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { escaped, isMain, json } from './policy.mjs';

export const LOG = 'merge-log.md';
const LOCK = 'lock';
const HOLDER = 'holder.json';
// A merge holds the lock for seconds to a few minutes; one older than this was left behind.
export const LOCK_LIMIT = 15 * 60_000;

const REF = /^([A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?#)[A-Za-z0-9._-]+)#([1-9]\d*)$/;
// { repo, n } of a <ref>; anything else throws.
export function parseRef(ref) {
  const found = REF.exec(ref);
  if (!found) throw new Error(`${escaped(String(ref))} is no <owner>/<repo>#<n>`);
  return { repo: found[1], n: Number(found[2]) };
}
// The <ref> that counts and lists hold, in lower case.
export const refOf = (repo, n) => `${repo.toLowerCase()}#${n}`;
export const keyOf = (repo, n) => `${repo.toLowerCase().replace('/', '+')}${n === undefined ? '' : `+${n}`}`;
export const prFile = (repo, n) => `pr-${keyOf(repo, n)}.json`;
export const tipFile = (repo) => `tip-${keyOf(repo)}.json`;
export const redMainFile = (repo) => `red-main-${keyOf(repo)}.json`;
export const claimFolder = (repo, n, head) => `claim-${keyOf(repo, n)}-${head}`;
export const mergeClaimFolder = (repo, n, head) => `merge-claim-${keyOf(repo, n)}-${head}`;
export const reviewClaimFolder = (repo, n, head) => `review-claim-${keyOf(repo, n)}-${head}`;
// A merge run's claim is live this long from its folder's mtime; its merge.mjs answers well within it.
export const MERGE_CLAIM_LIMIT = 30 * 60_000;
// Whether the folder in state is younger than limit at now: a claim folder's mtime is when its run made it.
export const live = (state, folder, limit, now) => { try { return now.getTime() - lstatSync(join(state, folder)).mtimeMs < limit; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };
export const maintainFile = (repo) => `maintain-${keyOf(repo)}.json`;
export const flakyFile = (repo) => `flaky-${keyOf(repo)}.json`;
export const isPrFile = (name) => /^pr-[a-z0-9][a-z0-9-]*\+[a-z0-9._-]+\+[1-9]\d*\.json$/.test(name);
// Every pull request state file, pr-*.json: a reader takes one that isPrFile rejects as unreadable, so a state it cannot place never lets a merge through.
export const prFiles = (state) => readdirSync(state).filter((name) => name.startsWith('pr-') && name.endsWith('.json'));

const text = (path) => { try { return readFileSync(path, 'utf8'); } catch { return null; } };
// The parsed file, or null for a missing or unreadable one: the caller rebuilds it or fails closed.
export const readState = (path) => { try { return JSON.parse(text(path) ?? 'null'); } catch { return null; } };
const MISSING = Symbol('missing'), UNREADABLE = Symbol('unreadable');
// The parsed file, MISSING or UNREADABLE (no JSON object or array); an error other than a missing file throws.
function load(path) {
  let raw;
  try { raw = readFileSync(path, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return MISSING; throw e; }
  try { const value = JSON.parse(raw); return value !== null && typeof value === 'object' ? value : UNREADABLE; } catch { return UNREADABLE; }
}
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// pr-<key>.json holds an object: other JSON in it is UNREADABLE, so the run rebuilds it.
const loadPr = (path) => { const value = load(path); return value === MISSING || isRecord(value) ? value : UNREADABLE; };

export const unique = () => `${process.pid}-${randomBytes(6).toString('hex')}`;
// Per project and UTC day: runs of the project bot, worker starts (a re-check or maintain run counts as one), runs per pull request, after which the catch-up counts that pull request for no condition until the UTC day ends, and auto-starts.
// An auto-start is a labeled entry of the day in auto-start.json: at the limit the pick precheck lists no more candidates (precheck.mjs).
export const LIMITS = { runs: 320, workerStarts: 120, prRuns: 12, autoStarts: 10 };
const COUNTED = ['runs', 'workerStarts', 'catchUp'];
const countable = (n) => Number.isInteger(n) && n >= 0;
// The counts of now's UTC day, counts-<YYYY-MM-DD>.json: { runs, workerStarts, catchUp (catch-up runs), prs: { <ref>: runs } }; a day without a file counts zero. add's counts, its runs also for add.pr, are added and written first; counts that are no non-negative integers, or a pr that is no <ref> in lower case, throw and write nothing.
// An unreadable or malformed file throws, so a limit never resets unseen. An add reads and writes under the file's write lock (writeLocked), so two runs that count at once both count; unless(counts) is asked there first, and true gives the counts read and writes nothing.
export function count(state, now, add = {}, { sleep = pause, unless = () => false } = {}) {
  if (!COUNTED.every((k) => add[k] === undefined || countable(add[k])) || !(add.pr === undefined || (REF.test(add.pr) && add.pr === add.pr.toLowerCase()))) throw new Error('count: add holds no counts');
  const file = join(state, `counts-${now.toISOString().slice(0, 10)}.json`);
  const read = () => {
    let counts = { runs: 0, workerStarts: 0, catchUp: 0, prs: {} };
    try { counts = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`${basename(file)} is unreadable`); }
    if (!COUNTED.every((k) => countable(counts?.[k])) || typeof counts.prs !== 'object' || !counts.prs || Array.isArray(counts.prs) || !Object.values(counts.prs).every(countable)) throw new Error(`${basename(file)} holds no counts`);
    return counts;
  };
  if (!Object.keys(add).length) return read();
  return writeLocked(file, () => {
    const counts = read();
    if (unless(counts)) return counts;
    const added = { ...counts, prs: { ...counts.prs } };
    for (const k of COUNTED) added[k] += add[k] ?? 0;
    if (add.pr) added.prs[add.pr] = (added.prs[add.pr] ?? 0) + (add.runs ?? 0);
    writeState(file, added);
    return added;
  }, sleep);
}

// A temporary file in the same folder, then a rename: a reader finds the old file or the new one, never a part of either. Gives the text written.
export function writeState(path, value) {
  const tmp = join(dirname(path), `.${basename(path)}.${unique()}.tmp`), body = `${JSON.stringify(value, null, 2)}\n`;
  try {
    writeFileSync(tmp, body, { flag: 'wx' });
    renameSync(tmp, path);
    return body;
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

// The pick precheck's run at now in gate.json: its result (slot, no slot, no issue, unread, auto-start, stalled or error), errors the errors in a row up to this run, and lastError the newest error's message, kept after a run without one. A missing or unreadable file counts no errors.
export function gate(state, now, result, error) {
  const before = readState(join(state, 'gate.json'));
  const errors = result === 'error' ? (countable(before?.errors) ? before.errors : 0) + 1 : 0;
  return writeState(join(state, 'gate.json'), { at: now.toISOString(), result, errors, lastError: error ?? before?.lastError ?? null });
}

// A project bot run's start: none at the daily limit of runs or worker starts. Else it counts { runs: 1, pr, catchUp } and starts, but a run about pull request pr that had LIMITS.prRuns runs today stops; report is true for the first such run of the day only, which the pull request's count tells, so the cap is reported once whatever its state file holds. pr is a <ref>.
// The limits are checked on the counts the add reads under the lock, so two runs that start at once never both pass one.
export function startRun(state, now, { pr, catchUp = false } = {}) {
  let limit = null;
  const counted = count(state, now, { runs: 1, ...(catchUp && { catchUp: 1 }), ...(pr !== undefined && { pr }) }, {
    unless: (c) => (limit = c.runs >= LIMITS.runs ? 'runs' : c.workerStarts >= LIMITS.workerStarts ? 'workerStarts' : null) !== null,
  });
  if (limit) return { go: false, limit };
  const before = pr === undefined ? 0 : counted.prs[pr] - 1;
  return before < LIMITS.prRuns ? { go: true } : { go: false, limit: 'prRuns', report: before === LIMITS.prRuns };
}

// One worker start, re-check or maintain run: none at LIMITS.workerStarts today, else it counts { workerStarts: 1 }, checked under the lock as startRun checks.
export function startWorker(state, now) {
  let full = false;
  count(state, now, { workerStarts: 1 }, { unless: (c) => (full = c.workerStarts >= LIMITS.workerStarts) });
  return full ? { go: false, limit: 'workerStarts' } : { go: true };
}

const WRITE_TRIES = 200;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// A folder's time in milliseconds; one gone meanwhile (its writer took the lock with it) counts as made now.
const madeAt = (folder) => { try { return lstatSync(folder).mtimeMs; } catch (e) { if (e.code === 'ENOENT') return Date.now(); throw e; } };
const holderIn = (file) => { try { const h = JSON.parse(readFileSync(file, 'utf8')); return Number.isInteger(h.pid) && h.pid > 0 && (typeof h.start === 'string' || h.start === null) ? h : null; } catch { return null; } };

// A state file's write lock: the folder <file>.lock holding one file named by its holder's token, which holds { pid, start }. A writer takes it by renaming a folder of its own, holding its token file, onto the path; the rename fails while a token file is there, since it replaces only an empty folder.
// Only a token whose process is gone is removed, by its own name, so a lock taken since is never touched and a live holder keeps the lock however long it pauses. A lock held through WRITE_TRIES waits throws.
export function writeLocked(path, fn, sleep = pause) {
  const lock = `${path}.lock`, token = unique(), own = `${lock}-new-${token}`;
  try {
    mkdirSync(own);
    writeFileSync(join(own, token), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? null }));
    for (let tries = 0; ; tries++) {
      try { renameSync(own, lock); break; } catch (e) { if (e.code !== 'ENOTEMPTY' && e.code !== 'EEXIST') throw e; }
      if (tries >= WRITE_TRIES) throw new Error(`${basename(path)} is locked by another write`);
      let names = [];
      try { names = readdirSync(lock); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      for (const name of names) {
        const holder = holderIn(join(lock, name));
        if (holder && gone(holder)) rmSync(join(lock, name), { force: true });
      }
      sleep(10);
    }
  } catch (e) { rmSync(own, { recursive: true, force: true }); throw e; }
  try {
    // A writer that died before its rename left its own folder: gone once its holder is, or, killed before it wrote a readable holder, once the folder is LOCK_LIMIT old (file times are wall-clock time).
    const prefix = `${basename(lock)}-new-`;
    for (const name of readdirSync(dirname(path)).filter((n) => n.startsWith(prefix))) {
      const folder = join(dirname(path), name), holder = holderIn(join(folder, name.slice(prefix.length)));
      if (holder ? gone(holder) : Date.now() - madeAt(folder) > LOCK_LIMIT) rmSync(folder, { recursive: true, force: true });
    }
    return fn();
  } finally {
    rmSync(join(lock, token), { force: true });
    try { rmdirSync(lock); } catch (e) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e; }
  }
}

// Replaces the object in the state file at path with next(current, unreadable), read under the file's write lock, so another run's write between the read and the replace is never lost. current is null for a missing file or one that holds no object (then unreadable is true); next gives null to write nothing.
// Each write counts version up by one from the file's, or from next's for a file without one (rebuild), which update compares. Gives the object written, or null.
export function change(path, next, { sleep = pause } = {}) {
  return writeLocked(path, () => {
    const loaded = load(path), current = isRecord(loaded) ? loaded : null;
    const value = next(current, loaded !== MISSING && current === null);
    if (value === null) return null;
    const written = { ...value, version: ((current ?? value).version ?? 0) + 1 };
    writeState(path, written);
    return written;
  }, sleep);
}

// Sets the fields of an object in the state file at path (change). A fields version is the one the caller read: another write since refuses the fields, so a decision taken on an older read is taken again, never written over another run's (a runs entry, held). A missing file starts empty; an unreadable one throws: rebuild it first.
// Gives { written, version }, version the file's after the call.
export function update(path, fields, options) {
  if (!isRecord(fields)) throw new Error('update: the fields are no JSON object');
  if (fields.version !== undefined && !(Number.isInteger(fields.version) && fields.version >= 0)) throw new Error('update: the version is no count');
  let version;
  const written = change(path, (current, unreadable) => {
    if (unreadable) throw new Error(`${basename(path)} is unreadable: rebuild it first`);
    version = current?.version ?? 0;
    return fields.version === undefined || fields.version === version ? { ...current, ...fields } : null;
  }, options);
  return { written: written !== null, version: written?.version ?? version };
}

// Adds entry to the list in the state file at path (answered.json, pending.json, security.json, declined.json, kept.json, red-main-claims.json, auto-start.json) unless it lists it; a missing file starts empty, and a <ref> or <owner/repo> first word is stored in lower case. Gives true when added.
// Under the file's write lock, as change() writes: two runs that add at once would else drop one entry.
export function append(path, entry, { sleep = pause } = {}) {
  if (typeof entry !== 'string' || !entry.trim() || /\p{Cc}/u.test(entry)) throw new Error('append: the entry is no single line');
  // A <ref> or security alert key (security.mjs) in the case a run typed would never match the lower-case form that catch-up and the next run look up.
  const [first, ...rest] = entry.split(' ');
  if (REF.test(first)) { const { repo, n } = parseRef(first); entry = [refOf(repo, n), ...rest].join(' '); }
  else if (REF.test(`${first}#1`)) entry = [first.toLowerCase(), ...rest].join(' ');
  return writeLocked(path, () => {
    const current = load(path);
    if (current !== MISSING && !Array.isArray(current)) throw new Error(`${basename(path)} holds no list`);
    const list = current === MISSING ? [] : current;
    if (list.includes(entry)) return false;
    writeState(path, [...list, entry]);
    return true;
  }, sleep);
}

// The state file of ref, pr-<key>.json, rebuilt from fields the run gathered (the pull request, its reviews and claim comment, worker-list, automations list), through change. Its version starts after now in milliseconds, so a version read before the rebuild never comes back. A file that was unreadable, or fields whose pull request merged (mergedAt) with no merge log line, also get mergeCommandAt and held "state rebuilt", which pause every merge until the owner's answer. A readable file is never replaced. Gives { held }.
export function rebuild(state, ref, fields, now, options) {
  const { repo, n: pr } = parseRef(ref);
  if (!isRecord(fields) || fields.pr !== pr || typeof fields.repo !== 'string' || fields.repo.toLowerCase() !== repo.toLowerCase()) throw new Error(`rebuild: the fields name no repo and pr of ${ref}`);
  const path = join(state, prFile(repo, pr));
  let held;
  change(path, (current, unreadable) => {
    if (current) throw new Error(`${basename(path)} is readable: nothing to rebuild`);
    held = unreadable || (fields.mergedAt != null && !logged(state, fields.repo, pr));
    return { ...fields, version: now.getTime(), ...(held && { mergeCommandAt: now.toISOString(), held: 'state rebuilt' }) };
  }, options);
  return { held };
}

// The owner's answer to a maintain question of repo in its maintain-<key>.json, { <id>: { approved, issue }, version } by the maintain run's finding id: each id of ids is decided, approved when approved lists it, through change, so an issue number another run writes meanwhile is never lost.
// approved null is a Hold, which decides none: its findings stay open and come back in a later maintain result. An unreadable file throws and stays, so no earlier decision or issue number is dropped. Gives the ids decided.
export function decide(state, repo, ids, approved, options) {
  if (typeof repo !== 'string' || !REF.test(`${repo}#1`)) throw new Error('decide: no owner/repo');
  if (approved === null) return [];
  const path = join(state, maintainFile(repo));
  change(path, (current, unreadable) => {
    if (unreadable) throw new Error(`${basename(path)} is unreadable: nothing decided`);
    const known = { ...current };
    for (const id of ids) known[id] = { ...known[id], approved: approved.includes(id) };
    return known;
  }, options);
  return ids;
}

// A flaky list keeps the tests seen last, and a test name is one log line: CI output sets both.
const FLAKY_TESTS = 200, FLAKY_NAME = 500;
// One sighting of the flaky test in repo's flaky-<key>.json, through change: a new test gets firstSeen now and count 1, a listed one count one up and moves to the end, past FLAKY_TESTS the first goes. An unreadable list throws and stays, so no count is lost. Gives the test's entry.
export function noteFlaky(state, repo, test, now, options) {
  if (typeof repo !== 'string' || !REF.test(`${repo}#1`)) throw new Error('flaky: no owner/repo');
  if (typeof test !== 'string' || !test.trim() || /\p{Cc}/u.test(test) || test.length > FLAKY_NAME) throw new Error(`flaky: the test is no single line of at most ${FLAKY_NAME} characters`);
  const path = join(state, flakyFile(repo));
  let entry;
  change(path, (current, unreadable) => {
    const tests = current?.tests ?? [];
    if (unreadable || !Array.isArray(tests) || !tests.every((t) => isRecord(t) && countable(t.count))) throw new Error(`${basename(path)} is unreadable: nothing counted`);
    const listed = tests.find((t) => t.test === test);
    entry = listed ? { ...listed, count: listed.count + 1 } : { test, firstSeen: now.toISOString(), count: 1 };
    return { ...current, tests: [...tests.filter((t) => t !== listed), entry].slice(-FLAKY_TESTS) };
  }, options);
  return entry;
}

export const appendLog = (state, line) => appendFileSync(join(state, LOG), `${line}\n`);
// An unreadable log counts as one without the line, so a merge command time without it keeps pausing merges.
export const logged = (state, repo, pr) => (text(join(state, LOG)) ?? '').split('\n').some((line) => line.includes(` ${repo} #${pr} `));

// A process's start time, which tells a reused process id from the holder: null when no process has that id, undefined when it cannot be read (ps did not run).
export function processStart(pid) {
  if (process.platform === 'linux') {
    // Field 22 of /proc/<pid>/stat, in clock ticks since boot; the fields start after the command name's closing parenthesis.
    let stat;
    try { stat = readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? null : undefined; }
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? undefined;
  }
  const r = spawnSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
  if (r.error) return undefined;
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

const holderOf = (raw) => {
  try {
    const h = JSON.parse(raw ?? '');
    // Process id 0 or a negative one would make kill() test a whole process group.
    return Number.isInteger(h.pid) && h.pid > 0 && (typeof h.start === 'string' || h.start === null) && !Number.isNaN(Date.parse(h.takenAt)) ? h : null;
  } catch { return null; }
};
// Gone: no process has the holder's id, or one with another start time. A process the caller may not see (EPERM) or a start time either side could not read counts as running: the age still ends the lock.
const gone = (h) => {
  try { process.kill(h.pid, 0); } catch (e) { if (e.code === 'ESRCH') return true; if (e.code !== 'EPERM') throw e; }
  const start = processStart(h.pid);
  return typeof start === 'string' && typeof h.start === 'string' && start !== h.start;
};

// null when no lock is taken, else { holder, raw, stale }: raw is the holder file's text (null when unreadable), which removeLock compares. A lock without a readable holder is held until the folder is LOCK_LIMIT old.
export function inspectLock(state, now = new Date()) {
  const dir = join(state, LOCK);
  let made;
  try { made = lstatSync(dir).mtimeMs; } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const raw = text(join(dir, HOLDER)), holder = holderOf(raw);
  const age = now.getTime() - (holder ? Date.parse(holder.takenAt) : made);
  return { holder, raw, stale: age > LOCK_LIMIT || (holder !== null && gone(holder)) };
}

// The holder file's text, or null when the lock is taken already. mkdir is atomic: of two runs one gets the folder.
export function takeLock(state, { pr, head }, now = new Date()) {
  const holder = { pid: process.pid, start: processStart(process.pid) ?? null, pr, head, takenAt: now.toISOString() };
  const dir = join(state, LOCK);
  try { mkdirSync(dir); } catch (e) { if (e.code === 'EEXIST') return null; throw e; }
  try {
    return writeState(join(dir, HOLDER), holder);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

// Removes the lock whose holder text is raw, as read before; true when removed. The rename makes the lock free in one step; a holder other than the one read (the lock was taken again meanwhile) is put back and gives false.
export function removeLock(state, raw) {
  const dir = join(state, LOCK), moved = join(state, `${LOCK}-removed-${unique()}`);
  try { renameSync(dir, moved); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  if (text(join(moved, HOLDER)) === raw) {
    rmSync(moved, { recursive: true, force: true });
    return true;
  }
  try { renameSync(moved, dir); } catch (e) { throw new Error(`the lock of another run is at ${moved} and could not be put back: ${e.code}`); }
  return false;
}

// Catch-up condition 1: the lock removed when it is still stale, reading its holder once more. Gives { removed, holder }.
export function unlock(state, now = new Date()) {
  const lock = inspectLock(state, now);
  if (!lock?.stale) return { removed: false, holder: lock?.holder ?? null };
  return { removed: removeLock(state, lock.raw), holder: lock.holder };
}

const USAGE = 'usage: node state.mjs count <state> [--pr <owner/repo#n>] [--catch-up] | count <state> --worker | read <file> | write <file> <fields file> | write <file> --add <entry> | decide <state> <owner/repo> --ids <id,...> (--approved <id,...> | --hold) | rebuild <state> <owner/repo#n> <fields file> | flaky <state> <owner/repo> <sort file> | unlock <state>';
const list = (value) => (value ? value.split(',') : []);
// __proto__ would set no key of a maintain file, and version is its write count.
const ID = /^(?!(?:__proto__|version)$)[\w.-]+$/;
const fieldsOf = (file) => {
  const fields = load(file);
  if (!isRecord(fields)) throw new Error(`${basename(file)} holds no JSON object`);
  return fields;
};

// Prints a JSON line; exit 1 for a start the limits refuse, a state file to rebuild or a write whose version another write passed, 2 for an error, which changes nothing.
export function main(argv, now = new Date()) {
  const [command, ...args] = argv;
  const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: { pr: { type: 'string' }, 'catch-up': { type: 'boolean' }, worker: { type: 'boolean' }, add: { type: 'string' }, ids: { type: 'string' }, approved: { type: 'string' }, hold: { type: 'boolean' } } });
  const [target, second, third] = positionals, given = Object.keys(values);
  const shape = (count, ...flags) => { if (positionals.length !== count || given.some((k) => !flags.includes(k))) throw new Error(USAGE); };
  if (command === 'count') {
    shape(1, 'pr', 'catch-up', 'worker');
    if (values.worker && given.length > 1) throw new Error(USAGE);
    const { repo, n } = values.pr === undefined ? {} : parseRef(values.pr);
    const pr = values.pr === undefined ? undefined : refOf(repo, n);
    const result = values.worker ? startWorker(target, now) : startRun(target, now, { pr, catchUp: values['catch-up'] });
    return { out: result, code: result.go ? 0 : 1 };
  }
  if (command === 'read') {
    shape(1);
    const value = isPrFile(basename(target)) ? loadPr(target) : load(target);
    if (value === MISSING || value === UNREADABLE) return { out: { rebuild: value === MISSING ? 'missing' : 'unreadable' }, code: 1 };
    return { out: value, code: 0 };
  }
  if (command === 'write') {
    if (values.add !== undefined) {
      shape(1, 'add');
      if (isPrFile(basename(target))) throw new Error(`${basename(target)} holds an object: --add writes a list`);
      return { out: { added: append(target, values.add) }, code: 0 };
    }
    shape(2);
    const fields = fieldsOf(second);
    if (isPrFile(basename(target)) && fields.version === undefined) throw new Error(`${basename(second)} names no version: the one the last state read or write of ${basename(target)} printed`);
    const result = update(target, fields);
    return { out: result, code: result.written ? 0 : 1 };
  }
  if (command === 'decide') {
    shape(2, 'ids', 'approved', 'hold');
    const ids = list(values.ids), approved = values.hold ? null : list(values.approved);
    if (!ids.length || !ids.every((id) => ID.test(id)) || Boolean(values.hold) === (values.approved !== undefined) || (approved && !approved.every((id) => ids.includes(id)))) throw new Error(USAGE);
    return { out: { decided: decide(target, second, ids, approved) }, code: 0 };
  }
  if (command === 'rebuild') {
    shape(3);
    return { out: rebuild(target, second, fieldsOf(third), now), code: 0 };
  }
  if (command === 'flaky') {
    // The test from red-run.mjs's printed line in a file: a name from a CI log is never typed into a command.
    shape(3);
    return { out: noteFlaky(target, second, fieldsOf(third).test, now), code: 0 };
  }
  if (command === 'unlock') {
    shape(1);
    return { out: unlock(target, now), code: 0 };
  }
  throw new Error(USAGE);
}

if (isMain(import.meta.url)) {
  try {
    const { out, code } = main(process.argv.slice(2));
    console.log(json(out));
    process.exitCode = code;
  } catch (e) {
    console.error(escaped(e.message));
    process.exitCode = 2;
  }
}
