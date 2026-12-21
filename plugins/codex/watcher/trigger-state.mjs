import { constants, closeSync, fstatSync, mkdirSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { DEDUP_KEY, readJournal, reduceRun, TRIGGER_NAME, validateRunId } from "../core/journal.mjs";
import { TRACKER_KEY } from "../core/registry.mjs";
import { stateFolder } from "../core/state.mjs";
import { edited, writeJson } from "./common.mjs";
const CURSOR = /^[\x21-\x7e]{1,256}$/;
const EVENT = /^[a-z]+(?:\.[a-z]+(?:-[a-z]+)*)?$/;
const MAX_SEEN = 1e3;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const dict = (from = {}) => Object.assign(/* @__PURE__ */ Object.create(null), from);
const folder = (env) => join(stateFolder(env), "watcher");
const triggerStateFile = (env = process.env) => join(folder(env), "triggers.json");
const repoKey = (repo) => repo.toLowerCase();
function check(repo, trigger) {
  if (!TRACKER_KEY.test(repo)) throw new Error(`trigger state: ${repo}: not a repository as owner/repo, or an outside tracker's key`);
  if (!TRIGGER_NAME.test(trigger)) throw new Error(`trigger state: ${trigger}: not a trigger name`);
}
function read(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code === "ENOENT") return { repos: {} };
    throw e;
  }
  const buf = Buffer.alloc(MAX_FILE_BYTES + 1);
  let size = 0;
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a plain file`);
    for (let n; size < buf.length && (n = readSync(fd, buf, size, buf.length - size, null)) > 0; ) size += n;
  } finally {
    closeSync(fd);
  }
  if (size > MAX_FILE_BYTES) throw new Error(`${file}: exceeds ${MAX_FILE_BYTES} bytes`);
  const parsed = JSON.parse(buf.toString("utf8", 0, size));
  const bad = () => new Error(`${file}: not a trigger state file`);
  if (!isObject(parsed) || !isObject(parsed["repos"])) throw bad();
  const repos = dict();
  for (const [repo, triggers] of Object.entries(parsed["repos"])) {
    if (!TRACKER_KEY.test(repo) || repo !== repoKey(repo) || !isObject(triggers)) throw bad();
    repos[repo] = dict();
    for (const [trigger, entry] of Object.entries(triggers)) {
      if (!TRIGGER_NAME.test(trigger) || !isObject(entry) || !isObject(entry["seen"])) throw bad();
      if (entry["cursor"] !== null && !(typeof entry["cursor"] === "string" && CURSOR.test(entry["cursor"]))) throw bad();
      if (entry["event"] !== void 0 && !(typeof entry["event"] === "string" && EVENT.test(entry["event"]))) throw bad();
      const last = entry["last"];
      if (last !== void 0 && !(isObject(last) && typeof last["head"] === "string" && CURSOR.test(last["head"]) && typeof last["at"] === "string" && !Number.isNaN(Date.parse(last["at"])))) throw bad();
      for (const [key, seen] of Object.entries(entry["seen"])) {
        if (!DEDUP_KEY.test(key) || !isObject(seen) || typeof seen["at"] !== "string") throw bad();
        if (seen["state"] === "passed") {
          if (seen["runId"] !== null) throw bad();
          continue;
        }
        if (typeof seen["runId"] !== "string" || seen["state"] !== "starting" && seen["state"] !== "started") throw bad();
        validateRunId(seen["runId"]);
      }
      repos[repo][trigger] = { cursor: entry["cursor"], ...entry["event"] === void 0 ? {} : { event: entry["event"] }, seen: dict(entry["seen"]), ...last === void 0 ? {} : { last: { head: last["head"], at: last["at"] } } };
    }
  }
  return { repos };
}
function write(file, state) {
  const size = Buffer.byteLength(`${JSON.stringify(state, null, 2)}
`);
  if (size > MAX_FILE_BYTES) throw new Error(`${file}: the trigger state would exceed ${MAX_FILE_BYTES} bytes`);
  writeJson(file, state);
}
function edit(env, fn) {
  mkdirSync(folder(env), { recursive: true, mode: 448 });
  const file = triggerStateFile(env);
  return edited(file, () => fn(read(file)));
}
const entryOf = (state, repo, trigger) => {
  const triggers = state.repos[repoKey(repo)] ??= dict();
  return triggers[trigger] ??= { cursor: null, seen: dict() };
};
function prune(entry) {
  const started = Object.entries(entry.seen).filter(([, s]) => s.state !== "starting").sort(([, a], [, b]) => b.at.localeCompare(a.at));
  for (const [key] of started.slice(MAX_SEEN)) delete entry.seen[key];
}
function startedFor(runId, repo, trigger, dedupKey, env) {
  const run = reduceRun(runId, readJournal(runId, { env }).events);
  return run.startedAt !== null && repoKey(run.tracker ?? run.repo ?? "") === repoKey(repo) && run.trigger === trigger && run.dedupKey === dedupKey;
}
function settle(entry, repo, trigger, env, { except, drop }) {
  for (const [key, seen] of Object.entries(entry.seen)) {
    if (seen.state !== "starting" || key === except) continue;
    if (startedFor(seen.runId, repo, trigger, key, env)) entry.seen[key] = { ...seen, state: "started" };
    else if (key === drop) delete entry.seen[key];
    else throw new Error(`trigger state: ${repo} ${trigger}: the event ${key} has not started yet; start it, or move the cursor past it naming its key`);
  }
}
function triggerCursor(repo, trigger, event, opts = {}) {
  check(repo, trigger);
  const entry = read(triggerStateFile(opts.env ?? process.env)).repos[repoKey(repo)]?.[trigger];
  return entry?.event === event ? entry.cursor : null;
}
function lastStart(repo, trigger, opts = {}) {
  check(repo, trigger);
  return read(triggerStateFile(opts.env ?? process.env)).repos[repoKey(repo)]?.[trigger]?.last ?? null;
}
function advanceCursor(repo, trigger, event, cursor, opts = {}) {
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
function startedKeys(repo, trigger, opts = {}) {
  check(repo, trigger);
  const env = opts.env ?? process.env;
  const seen = read(triggerStateFile(env)).repos[repoKey(repo)]?.[trigger]?.seen ?? {};
  return new Set(Object.entries(seen).filter(([key, s]) => s.state !== "starting" || startedFor(s.runId, repo, trigger, key, env)).map(([key]) => key));
}
function dropUnstarted(repo, trigger, key, opts = {}) {
  check(repo, trigger);
  const env = opts.env ?? process.env;
  edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    const seen = entry.seen[key];
    if (seen?.state !== "starting" || startedFor(seen.runId, repo, trigger, key, env)) return;
    delete entry.seen[key];
    write(triggerStateFile(env), state);
  });
}
function dropUnread(repo, trigger, given, opts = {}) {
  check(repo, trigger);
  const env = opts.env ?? process.env;
  const seen = read(triggerStateFile(env)).repos[repoKey(repo)]?.[trigger]?.seen ?? {};
  if (!Object.entries(seen).some(([key, s]) => s.state === "starting" && !given.has(key))) return [];
  return edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    const dropped = Object.entries(entry.seen).filter(([key, s]) => s.state === "starting" && !given.has(key) && !startedFor(s.runId, repo, trigger, key, env)).map(([key]) => key);
    for (const key of dropped) delete entry.seen[key];
    if (dropped.length) write(triggerStateFile(env), state);
    return dropped;
  });
}
function passEvent(repo, trigger, key, opts = {}) {
  check(repo, trigger);
  if (!DEDUP_KEY.test(key)) throw new Error(`trigger state: dedupKey ${key}: 1 to 256 printable ASCII characters without a space`);
  const env = opts.env ?? process.env;
  edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    if (entry.seen[key]) return;
    entry.seen[key] = { runId: null, at: opts.at ?? (/* @__PURE__ */ new Date()).toISOString(), state: "passed" };
    prune(entry);
    write(triggerStateFile(env), state);
  });
}
function startTriggered({ repo, trigger, event, dedupKey, cursor, runId, head }, start, opts = {}) {
  check(repo, trigger);
  if (!DEDUP_KEY.test(dedupKey)) throw new Error(`trigger state: dedupKey ${dedupKey}: 1 to 256 printable ASCII characters without a space`);
  if (cursor !== void 0 && cursor !== null && !CURSOR.test(cursor)) throw new Error(`trigger state: cursor ${cursor}: 1 to 256 printable ASCII characters without a space`);
  if (head !== void 0 && !CURSOR.test(head)) throw new Error(`trigger state: head ${head}: 1 to 256 printable ASCII characters without a space`);
  validateRunId(runId);
  const env = opts.env ?? process.env;
  const file = triggerStateFile(env);
  return edit(env, (state) => {
    const entry = entryOf(state, repo, trigger);
    settle(entry, repo, trigger, env, { except: dedupKey });
    const prior = entry.seen[dedupKey];
    if (prior?.state === "passed") return { started: false, runId: "" };
    if (prior && (prior.state === "started" || startedFor(prior.runId, repo, trigger, dedupKey, env))) {
      if (prior.state === "starting") {
        entry.seen[dedupKey] = { ...prior, state: "started" };
        write(file, state);
      }
      return { started: false, runId: prior.runId };
    }
    const at = opts.at ?? (/* @__PURE__ */ new Date()).toISOString();
    entry.seen[dedupKey] = { runId, at, state: "starting" };
    write(file, state);
    start(runId);
    if (!startedFor(runId, repo, trigger, dedupKey, env)) throw new Error(`trigger state: run ${runId} holds no run.started for ${repo} ${trigger} ${dedupKey}`);
    entry.seen[dedupKey] = { runId, at, state: "started" };
    if (cursor !== void 0 && cursor !== null) Object.assign(entry, { cursor, event });
    if (head !== void 0) entry.last = { head, at };
    prune(entry);
    write(file, state);
    return { started: true, runId };
  });
}
export {
  advanceCursor,
  dropUnread,
  dropUnstarted,
  lastStart,
  passEvent,
  startTriggered,
  startedKeys,
  triggerCursor,
  triggerStateFile
};
