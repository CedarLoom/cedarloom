import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { RISKS, TEMPLATE_ID, TRANSITION_OUTCOMES } from "./flow.mjs";
import { OVERRIDE_SOURCES, OVERRIDE_STEPS } from "./model-override.mjs";
import { withLock } from "./lock.mjs";
import { REPO_NAME, TRACKER_KEY } from "./registry.mjs";
import { REVIEWER, VERDICT_VALUES as VERDICTS } from "./verdict.mjs";
import { stateFolder } from "./state.mjs";
const MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;
const DEFAULT_LOCK_WAIT_MS = 5e3;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const TRIGGER_NAME = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
const DEDUP_KEY = /^[\x21-\x7e]{1,256}$/;
const MAX_CHAIN_DEPTH = 3;
const SAFE_BASENAME = /^[A-Za-z0-9._-]{1,128}$/;
const HASH_HEX = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const isPlanHash = (v) => typeof v === "string" && SHA256_HEX.test(v);
const PROPOSAL_ID = /^[a-f0-9]{12}$/;
const TASK_KEY_RE = /^([^#\s]+)#([1-9]\d*)$/;
const ISO_TS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|([+-])(\d{2}):(\d{2}))$/;
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const STEP_OUTCOMES = ["ok", "failed", "skipped", "stopped"];
const GATE_DECISIONS = ["approved", "rejected", "deferred"];
const PROPOSAL_ORIGINS = ["backlog", "kaizen"];
const TASK_KINDS = ["build", "follow-up", "conflict", "review", "fix", "schedule"];
const TASK_OUTCOMES = ["closed", "failed", "question", "refused", "stopped", "timed out", "stalled", "capped", "limit", "taken"];
const WAIT_CAUSES = ["owner", "limit", "unwatched", "ci"];
const DISMISS_TYPES = ["wontfix", "fixed", "wrong"];
const dismissalReturns = (type) => type === "fixed" || type === "wrong";
const atPlace = (s, place) => (s.target ?? null) === (place.target ?? null) && (s.branchPath ?? []).join("\0") === (place.branchPath ?? []).join("\0");
const WORKER_FAILURES = ["ended without a result file", "stalled", "met a GitHub 5xx"];
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;
const isPosInt = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 1;
const isNonNegInt = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isRisk = (v) => typeof v === "string" && RISKS.includes(v);
const riskRank = (r) => RISKS.indexOf(r);
const isSafeBasename = (s) => typeof s === "string" && SAFE_BASENAME.test(s) && s !== "." && s !== "..";
const isArtifactId = (s) => typeof s === "string" && RUN_ID.test(s);
function isValidIsoTimestamp(s) {
  if (typeof s !== "string") return false;
  const m = ISO_TS.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (m[8] !== void 0) {
    const tzHour = Number(m[9]);
    const tzMinute = Number(m[10]);
    if (tzHour > 23 || tzMinute > 59) return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return false;
  return Number.isFinite(Date.parse(s));
}
function validateRunId(runId) {
  if (typeof runId !== "string" || !RUN_ID.test(runId) || runId === "." || runId === "..") {
    throw new Error(`invalid runId: ${String(runId)}`);
  }
  return runId;
}
function normalizeTaskKey(key) {
  if (typeof key !== "string") throw new Error("taskKey must be a string");
  const trimmed = key.trim();
  const m = TASK_KEY_RE.exec(trimmed);
  if (!m || !TRACKER_KEY.test(m[1] ?? "") || !isPosInt(Number(m[2]))) {
    throw new Error(`invalid taskKey: ${key}`);
  }
  return `${(m[1] ?? "").toLowerCase()}#${Number(m[2])}`;
}
function normalizeTaskKeys(keys, label) {
  if (!Array.isArray(keys)) throw new Error(`${label} must be an array of owner/repo#number`);
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const raw of keys) {
    const norm = normalizeTaskKey(raw);
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}
const runsRoot = (env = process.env) => join(stateFolder(env), "watcher", "runs");
const runDir = (runId, env = process.env) => join(runsRoot(env), validateRunId(runId));
const journalPath = (runId, env = process.env) => join(runDir(runId, env), "journal.jsonl");
const artifactsDir = (runId, env = process.env) => join(runDir(runId, env), "artifacts");
function assertTrustedDirStat(path, st) {
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`${path}: not a real directory`);
  }
  if ((st.mode & 18) !== 0) {
    throw new Error(`${path}: directory must not be group- or world-writable`);
  }
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) {
    throw new Error(`${path}: directory is not owned by the current user`);
  }
}
function assertContainedDir(root, segments, create) {
  if (create) mkdirSync(root, { recursive: true, mode: 448 });
  let rootStat;
  try {
    rootStat = lstatSync(root);
  } catch (e) {
    if (!create && e.code === "ENOENT") return null;
    throw e;
  }
  assertTrustedDirStat(root, rootStat);
  const realRoot = realpathSync(root);
  let cur = root;
  for (const seg of segments) {
    cur = join(cur, seg);
    if (create) {
      try {
        mkdirSync(cur, { mode: 448 });
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
    }
    let st;
    try {
      st = lstatSync(cur);
    } catch (e) {
      if (!create && e.code === "ENOENT") return null;
      throw e;
    }
    assertTrustedDirStat(cur, st);
  }
  const realTarget = realpathSync(cur);
  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${sep}`)) {
    throw new Error(`${cur}: escapes ${root}`);
  }
  return cur;
}
function readRegularBuffer(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
function readBoundedRegularFile(file, maxBytes) {
  const fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${file}: not a regular file`);
    if (st.size > maxBytes) throw new Error(`${file}: exceeds ${maxBytes} byte limit`);
    const chunks = [];
    let total = 0;
    const chunkSize = 65536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (; ; ) {
      const remaining = maxBytes + 1 - total;
      const toRead = Math.min(chunkSize, remaining);
      const n = readSync(fd, scratch, 0, toRead, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) throw new Error(`${file}: exceeds ${maxBytes} byte limit`);
      chunks.push(Buffer.from(scratch.subarray(0, n)));
    }
    return { buf: Buffer.concat(chunks, total), stat: st };
  } finally {
    closeSync(fd);
  }
}
function appendRegularText(file, text) {
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | NOFOLLOW | NONBLOCK, 384);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}
const REASON_CLASSES = ["no result", "job folder gone", "refused", "rerun", "github 5xx", "conflict", "checks red", "out of time", "cap", "stopped", "other"];
function validateTaskIndexEvent(v) {
  if (!isObject(v)) throw new Error("taskEvent must be an object");
  if (!isValidIsoTimestamp(v["at"])) throw new Error("taskEvent.at must be a valid ISO timestamp");
  if (typeof v["repo"] !== "string" || !REPO_NAME.test(v["repo"])) throw new Error("taskEvent.repo must be owner/repo");
  if (v["issue"] !== null && !isPosInt(v["issue"])) throw new Error("taskEvent.issue must be a positive integer or null");
  if (v["pr"] !== null && !isPosInt(v["pr"])) throw new Error("taskEvent.pr must be a positive integer or null");
  const kind = v["event"];
  if (kind === "queued" || kind === "claimed") return v;
  if (kind === "ended") {
    if (!isNonEmptyString(v["job"])) throw new Error("taskEvent.job must be non-empty");
    if (typeof v["kind"] !== "string" || !TASK_KINDS.includes(v["kind"])) throw new Error("taskEvent.kind is invalid");
    if (!isValidIsoTimestamp(v["start"])) throw new Error("taskEvent.start must be a valid ISO timestamp");
    if (v["exitAt"] !== null && !isValidIsoTimestamp(v["exitAt"])) throw new Error("taskEvent.exitAt must be a valid ISO timestamp or null");
    if (typeof v["active"] !== "number" || !Number.isFinite(v["active"]) || v["active"] < 0) throw new Error("taskEvent.active must be a non-negative number");
    const waits = v["waits"];
    if (!isObject(waits) || !WAIT_CAUSES.every((c) => typeof waits[c] === "number" && Number.isFinite(waits[c]) && waits[c] >= 0)) {
      throw new Error("taskEvent.waits must hold non-negative numbers per wait cause");
    }
    if (!Array.isArray(v["ownerWaits"]) || !v["ownerWaits"].every((w) => isObject(w) && isValidIsoTimestamp(w["from"]) && isValidIsoTimestamp(w["to"]))) {
      throw new Error("taskEvent.ownerWaits must be an array of { from, to } ISO intervals");
    }
    if (v["outcome"] !== null && (typeof v["outcome"] !== "string" || !TASK_OUTCOMES.includes(v["outcome"]))) {
      throw new Error("taskEvent.outcome is invalid");
    }
    if (!isNonEmptyString(v["sessionProvider"])) throw new Error("taskEvent.sessionProvider must be non-empty");
    if (v["agent"] !== null && typeof v["agent"] !== "string") throw new Error("taskEvent.agent must be string or null");
    if (v["model"] !== null && typeof v["model"] !== "string") throw new Error("taskEvent.model must be string or null");
    if (v["effort"] !== null && typeof v["effort"] !== "string") throw new Error("taskEvent.effort must be string or null");
    if (v["tokens"] !== "unreadable") {
      if (!Array.isArray(v["tokens"]) || !v["tokens"].every(
        (t) => isObject(t) && typeof t["agent"] === "string" && typeof t["model"] === "string" && (t["account"] === null || typeof t["account"] === "string") && typeof t["subagent"] === "boolean" && (t["subagent_type"] === void 0 || typeof t["subagent_type"] === "string") && typeof t["reviewer"] === "boolean" && isNonNegInt(t["input_tokens"]) && isNonNegInt(t["output_tokens"]) && isNonNegInt(t["cache_creation_input_tokens"]) && isNonNegInt(t["cache_read_input_tokens"])
      )) {
        throw new Error("taskEvent.tokens must be valid Tokens[] or unreadable");
      }
    }
    if (v["sessions"] !== "unreadable" && (!Array.isArray(v["sessions"]) || !v["sessions"].every((s) => typeof s === "string"))) {
      throw new Error("taskEvent.sessions must be string[] or unreadable");
    }
    if (v["calls"] !== null && v["calls"] !== "unreadable") {
      const c = v["calls"];
      if (!isObject(c) || !isNonNegInt(c["failed"]) || !isNonNegInt(c["repeated"])) {
        throw new Error("taskEvent.calls must be { failed, repeated }, null, or unreadable");
      }
    }
    if (v["first"] !== void 0 && !isNonEmptyString(v["first"])) throw new Error("taskEvent.first must be a non-empty string");
    if (v["overridden"] !== void 0 && v["overridden"] !== true) throw new Error("taskEvent.overridden must be true");
    if (v["waitedOut"] !== void 0 && v["waitedOut"] !== true) throw new Error("taskEvent.waitedOut must be true");
    if (v["modelMismatch"] !== void 0 && v["modelMismatch"] !== true) throw new Error("taskEvent.modelMismatch must be true");
    if (v["maxGap"] !== void 0 && (typeof v["maxGap"] !== "number" || !Number.isFinite(v["maxGap"]) || v["maxGap"] < 0)) {
      throw new Error("taskEvent.maxGap must be a non-negative number");
    }
    if (v["reason"] !== void 0) {
      const r = v["reason"];
      if (!isObject(r) || typeof r["class"] !== "string" || !REASON_CLASSES.includes(r["class"]) || typeof r["text"] !== "string") {
        throw new Error("taskEvent.reason must be { class, text }");
      }
    }
    if (v["version"] !== void 0 && typeof v["version"] !== "string") throw new Error("taskEvent.version must be a string");
    if (v["tracker"] !== void 0 && !isNonEmptyString(v["tracker"])) throw new Error("taskEvent.tracker must be a non-empty string");
    return v;
  }
  if (kind === "closed") {
    if (v["state"] !== "merged" && v["state"] !== "closed") throw new Error("taskEvent.state must be merged or closed");
    if (!isValidIsoTimestamp(v["pushed"]) || !isValidIsoTimestamp(v["opened"])) throw new Error("taskEvent.pushed/opened must be valid ISO timestamps");
    if (!Array.isArray(v["ci"]) || !v["ci"].every((c) => isObject(c) && isValidIsoTimestamp(c["start"]) && isValidIsoTimestamp(c["end"]) && (c["result"] === "red" || c["result"] === "green"))) {
      throw new Error("taskEvent.ci must be an array of { start, end, result }");
    }
    if (!Array.isArray(v["reviews"]) || !v["reviews"].every(
      (r) => isObject(r) && isValidIsoTimestamp(r["start"]) && isValidIsoTimestamp(r["end"]) && isObject(r["findings"]) && isNonNegInt(r["findings"]["blocking"]) && isNonNegInt(r["findings"]["important"]) && isNonNegInt(r["findings"]["minor"])
    )) {
      throw new Error("taskEvent.reviews must be an array of { start, end, findings }");
    }
    if (!isNonNegInt(v["questions"])) throw new Error("taskEvent.questions must be a non-negative integer");
    if (!Array.isArray(v["owner"]) || !v["owner"].every((s) => isObject(s) && isValidIsoTimestamp(s["start"]) && (s["end"] === null || isValidIsoTimestamp(s["end"])))) {
      throw new Error("taskEvent.owner must be an array of { start, end } spans");
    }
    if (v["mergeCommit"] !== void 0 && v["mergeCommit"] !== null && !isNonEmptyString(v["mergeCommit"])) {
      throw new Error("taskEvent.mergeCommit must be a non-empty string or null");
    }
    if (v["bots"] !== void 0 && (!Array.isArray(v["bots"]) || !v["bots"].every((b) => isObject(b) && isNonEmptyString(b["bot"]) && typeof b["addressed"] === "boolean"))) {
      throw new Error("taskEvent.bots must be an array of { bot, addressed }");
    }
    return v;
  }
  if (kind === "reverted") {
    if (!isNonEmptyString(v["merge"]) || !isNonEmptyString(v["commit"])) throw new Error("taskEvent.merge/commit must be non-empty");
    return v;
  }
  throw new Error(`unknown taskEvent.event: ${String(kind)}`);
}
const STAGES = ["build", "review", "merge"];
const isStage = (value) => STAGES.includes(value);
const MAX_SUMMARY = 2e3;
const MAX_FILED = 10;
function checkFiled(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_FILED || !value.every(isPosInt) || new Set(value).size !== value.length) throw new Error(`filed must list 1 to ${MAX_FILED} different issue numbers`);
}
function checkSummary(value) {
  if (typeof value !== "string" || value.length > MAX_SUMMARY || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(value)) {
    throw new Error(`summary must be text of at most ${MAX_SUMMARY} characters, without control characters but newline and tab`);
  }
}
function checkPlace(raw, name) {
  const path = raw["branchPath"];
  if (path !== void 0 && (!Array.isArray(path) || !path.length || !path.every(isNonEmptyString))) throw new Error(`${name}.branchPath must be a non-empty list of non-empty strings`);
  if (raw["target"] !== void 0 && !isNonNegInt(raw["target"])) throw new Error(`${name}.target must be a non-negative safe integer`);
}
const TEXT = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,300}$/u;
function checkModels(models) {
  const bad = (why) => new Error(`run.started.models${why}`);
  if (typeof models !== "object" || models === null || Array.isArray(models)) throw bad(" must be an object");
  const m = models;
  for (const key of Object.keys(m)) if (key !== "ignored" && !OVERRIDE_STEPS.includes(key)) throw bad(` has an unknown key ${key}`);
  const texts = (v) => Array.isArray(v) && v.length > 0 && v.every((t) => typeof t === "string" && TEXT.test(t));
  for (const step of OVERRIDE_STEPS) {
    const s = m[step];
    if (s === void 0) continue;
    const candidates = s["candidates"];
    if (!Array.isArray(candidates) || !candidates.length || !candidates.every((c) => typeof c === "object" && c !== null && TEXT.test(String(c["agent"] ?? "")) && TEXT.test(String(c["model"] ?? "")) && (c["effort"] === void 0 || TEXT.test(String(c["effort"]))))) throw bad(`.${step}.candidates must be a non-empty list of { agent, model, effort? }`);
    if (!OVERRIDE_SOURCES.includes(s["from"])) throw bad(`.${step}.from must be one of ${OVERRIDE_SOURCES.join(", ")}`);
    if (s["by"] !== void 0 && !(typeof s["by"] === "string" && TEXT.test(s["by"]))) throw bad(`.${step}.by must be a login`);
    if (!texts(s["asked"])) throw bad(`.${step}.asked must be a non-empty list of texts`);
  }
  const ignored = m["ignored"];
  if (ignored !== void 0 && !(Array.isArray(ignored) && ignored.every((i) => typeof i === "object" && i !== null && texts([i["what"]]) && texts([i["why"]])))) throw bad(".ignored must be a list of { what, why }");
}
function checkOptionalString(obj, key, nonEmpty = false) {
  const val = obj[key];
  if (val === void 0) return;
  if (typeof val !== "string" || nonEmpty && val.trim().length === 0) {
    throw new Error(`${key} must be a${nonEmpty ? " non-empty" : ""} string`);
  }
}
function validateJournalEvent(raw) {
  if (!isObject(raw)) throw new Error("journal event must be a JSON object");
  if (!isPosInt(raw["seq"])) throw new Error("seq must be a positive safe integer");
  if (!isValidIsoTimestamp(raw["at"])) throw new Error("at must be a valid ISO-8601 timestamp");
  const event = raw["event"];
  if (typeof event !== "string") throw new Error("event must be a string");
  switch (event) {
    case "run.started": {
      if (typeof raw["repo"] !== "string" || !REPO_NAME.test(raw["repo"])) throw new Error("run.started.repo must be owner/repo");
      if (!isNonEmptyString(raw["template"])) throw new Error("run.started.template must be non-empty");
      if (!isRisk(raw["risk"])) throw new Error("run.started.risk must be routine, elevated, or critical");
      if (raw["issue"] !== void 0 && raw["issue"] !== null && !isPosInt(raw["issue"])) throw new Error("run.started.issue must be a positive integer or null");
      if (raw["pr"] !== void 0 && raw["pr"] !== null && !isPosInt(raw["pr"])) throw new Error("run.started.pr must be a positive integer or null");
      const taskKeys = raw["taskKeys"] !== void 0 ? normalizeTaskKeys(raw["taskKeys"], "run.started.taskKeys") : void 0;
      for (const k of ["branch", "jobId", "agent", "model", "effort", "sessionProvider"]) checkOptionalString(raw, k);
      if (raw["tracker"] !== void 0 && (typeof raw["tracker"] !== "string" || !TRACKER_KEY.test(raw["tracker"]) || raw["issue"] === void 0 || raw["issue"] === null)) throw new Error("run.started.tracker must be a tracker key, with an issue");
      if (raw["key"] !== void 0 && (raw["key"] !== true || raw["tracker"] === void 0)) throw new Error("run.started.key must be true, with a tracker");
      if (raw["queued"] !== void 0 && (raw["queued"] !== true || raw["issue"] === void 0 || raw["issue"] === null)) throw new Error("run.started.queued must be true, with an issue");
      if (raw["retry"] !== void 0 && (raw["retry"] !== true || raw["issue"] === void 0 || raw["issue"] === null)) throw new Error("run.started.retry must be true, with an issue");
      const group = raw["batch"];
      const others = isObject(group) ? group["issues"] : void 0;
      if (group !== void 0 && !(isObject(group) && isPosInt(group["hardFiles"]) && isPosInt(raw["issue"]) && Array.isArray(others) && others.length >= 1 && others.every(isPosInt) && (/* @__PURE__ */ new Set([...others, raw["issue"]])).size === others.length + 1)) throw new Error("run.started.batch must list issues other than the run's issue, with a hardFiles of a positive integer");
      if (raw["trigger"] !== void 0 && (typeof raw["trigger"] !== "string" || !TRIGGER_NAME.test(raw["trigger"]))) throw new Error("run.started.trigger must be a trigger name");
      if (raw["dedupKey"] !== void 0 && (typeof raw["dedupKey"] !== "string" || !DEDUP_KEY.test(raw["dedupKey"]))) throw new Error("run.started.dedupKey must be 1 to 256 printable ASCII characters without a space");
      if (raw["trigger"] === void 0 !== (raw["dedupKey"] === void 0)) throw new Error("run.started.trigger and run.started.dedupKey go together");
      if (raw["parentRunId"] !== void 0 && (typeof raw["parentRunId"] !== "string" || !RUN_ID.test(raw["parentRunId"]))) throw new Error("run.started.parentRunId must be a run id");
      const depth = raw["chainDepth"];
      if (depth !== void 0 && !(isNonNegInt(depth) && depth <= MAX_CHAIN_DEPTH)) throw new Error(`run.started.chainDepth must be an integer from 0 to ${MAX_CHAIN_DEPTH}`);
      if (raw["parentRunId"] !== void 0 !== (depth ?? 0) > 0) throw new Error("run.started.parentRunId goes with a chainDepth of 1 or more, and only with one");
      if (raw["chainOf"] !== void 0 && (typeof raw["chainOf"] !== "string" || !TEMPLATE_ID.test(raw["chainOf"]))) throw new Error("run.started.chainOf must be a flow id");
      const next = raw["next"];
      if (next !== void 0 && !(Array.isArray(next) && next.length >= 1 && next.length <= 2 && next.every((t) => typeof t === "string" && TEMPLATE_ID.test(t)))) throw new Error("run.started.next must list 1 or 2 flow ids");
      if (next !== void 0 && raw["chainOf"] === void 0) throw new Error("run.started.next goes with chainOf");
      if (raw["planHash"] !== void 0 && !isPlanHash(raw["planHash"])) throw new Error("run.started.planHash must be 64 lowercase hex characters");
      checkOptionalString(raw, "entry", true);
      if (raw["models"] !== void 0) checkModels(raw["models"]);
      return taskKeys !== void 0 ? { ...raw, taskKeys } : raw;
    }
    case "step.started": {
      if (!isNonEmptyString(raw["step"])) throw new Error("step.started.step must be non-empty");
      if (!isNonEmptyString(raw["kind"])) throw new Error("step.started.kind must be non-empty");
      for (const k of ["agent", "model", "effort", "skill"]) checkOptionalString(raw, k);
      checkPlace(raw, "step.started");
      return raw;
    }
    case "step.ended": {
      if (!isNonEmptyString(raw["step"])) throw new Error("step.ended.step must be non-empty");
      if (typeof raw["outcome"] !== "string" || !STEP_OUTCOMES.includes(raw["outcome"])) {
        throw new Error("step.ended.outcome is invalid");
      }
      if (raw["transition"] !== void 0) {
        if (typeof raw["transition"] !== "string" || !TRANSITION_OUTCOMES.includes(raw["transition"])) throw new Error("step.ended.transition is invalid");
        if (raw["outcome"] !== "ok" && raw["outcome"] !== "failed") throw new Error("step.ended.transition goes only with the outcome ok or failed");
      }
      checkOptionalString(raw, "reason");
      if (raw["durationMs"] !== void 0 && (typeof raw["durationMs"] !== "number" || !Number.isFinite(raw["durationMs"]) || raw["durationMs"] < 0)) {
        throw new Error("step.ended.durationMs must be a non-negative finite number");
      }
      if (raw["selectedIndex"] !== void 0 && (!isNonNegInt(raw["selectedIndex"]) || raw["transition"] === void 0)) throw new Error("step.ended.selectedIndex must be a non-negative safe integer, with a transition");
      if (raw["failure"] !== void 0 && (!WORKER_FAILURES.includes(raw["failure"]) || raw["transition"] !== "fail")) throw new Error(`step.ended.failure must be one of ${WORKER_FAILURES.join(", ")}, with transition fail`);
      if (raw["summary"] !== void 0) checkSummary(raw["summary"]);
      if (raw["filed"] !== void 0) checkFiled(raw["filed"]);
      checkPlace(raw, "step.ended");
      return raw;
    }
    case "claim.acquired": {
      if (!isNonEmptyString(raw["holder"])) throw new Error("claim.acquired.holder must be non-empty");
      if (!isPosInt(raw["generation"])) throw new Error("claim.acquired.generation must be a positive safe integer");
      const taskKeys = raw["taskKeys"] !== void 0 ? normalizeTaskKeys(raw["taskKeys"], "claim.acquired.taskKeys") : void 0;
      checkOptionalString(raw, "reason");
      return taskKeys !== void 0 ? { ...raw, taskKeys } : raw;
    }
    case "claim.taken": {
      if (!isPosInt(raw["generation"])) throw new Error("claim.taken.generation must be a positive safe integer");
      return raw;
    }
    case "claim.released": {
      if (!isPosInt(raw["generation"])) throw new Error("claim.released.generation must be a positive safe integer");
      checkOptionalString(raw, "holder", true);
      checkOptionalString(raw, "reason");
      if (raw["summary"] !== void 0) checkSummary(raw["summary"]);
      if (raw["stage"] !== void 0 && !isStage(raw["stage"])) throw new Error(`claim.released.stage must be one of ${STAGES.join(", ")}`);
      return raw;
    }
    case "artifact.recorded": {
      if (!isArtifactId(raw["id"])) throw new Error('artifact.recorded.id must be a letter or digit, then at most 127 letters, digits, ".", "_" or "-"');
      if (!isSafeBasename(raw["name"])) throw new Error("artifact.recorded.name must be a safe basename");
      if (!isNonEmptyString(raw["kind"])) throw new Error("artifact.recorded.kind must be non-empty");
      if (typeof raw["sha256"] !== "string" || !SHA256_HEX.test(raw["sha256"])) throw new Error("artifact.recorded.sha256 must be 64 lowercase hex");
      if (!isNonNegInt(raw["bytes"]) || raw["bytes"] > MAX_ARTIFACT_BYTES) throw new Error(`artifact.recorded.bytes must be 0..${MAX_ARTIFACT_BYTES}`);
      const expectedPath = `artifacts/${raw["sha256"]}-${raw["name"]}`;
      if (raw["path"] !== expectedPath) throw new Error(`artifact.recorded.path must equal ${expectedPath}`);
      checkOptionalString(raw, "step", true);
      return raw;
    }
    case "verdict.recorded": {
      if (!isNonEmptyString(raw["step"])) throw new Error("verdict.recorded.step must be non-empty");
      if (!isNonEmptyString(raw["reviewer"])) throw new Error("verdict.recorded.reviewer must be non-empty");
      if (typeof raw["verdict"] !== "string" || !VERDICTS.includes(raw["verdict"])) throw new Error("verdict.recorded.verdict is invalid");
      if (raw["verdict"] === "needs-human" ? typeof raw["reason"] !== "string" || !REVIEWER.test(raw["reason"]) : raw["reason"] !== void 0) throw new Error("verdict.recorded.reason is invalid");
      if (typeof raw["treeSha"] !== "string" || !HASH_HEX.test(raw["treeSha"])) throw new Error("verdict.recorded.treeSha must be 40 or 64 hex");
      if (typeof raw["baseSha"] !== "string" || !HASH_HEX.test(raw["baseSha"])) throw new Error("verdict.recorded.baseSha must be 40 or 64 hex");
      if (raw["headSha"] !== void 0 && (typeof raw["headSha"] !== "string" || !HASH_HEX.test(raw["headSha"]))) throw new Error("verdict.recorded.headSha must be 40 or 64 hex");
      if (!isNonEmptyString(raw["ruleHash"])) throw new Error("verdict.recorded.ruleHash must be non-empty");
      checkOptionalString(raw, "vendor", true);
      checkOptionalString(raw, "artifactId", true);
      if (raw["durationMs"] !== void 0 && !isNonNegInt(raw["durationMs"])) throw new Error("verdict.recorded.durationMs must be a non-negative integer");
      for (const key of ["findings", "raised"]) {
        const f = raw[key];
        if (f !== void 0 && (!isObject(f) || !isNonNegInt(f["blocking"]) || !isNonNegInt(f["important"]) || !isNonNegInt(f["minor"]))) {
          throw new Error(`verdict.recorded.${key} must hold non-negative integer blocking, important, minor`);
        }
      }
      return raw;
    }
    case "gate.opened": {
      if (!isNonEmptyString(raw["gateId"])) throw new Error("gate.opened.gateId must be non-empty");
      if (!isNonEmptyString(raw["kind"])) throw new Error("gate.opened.kind must be non-empty");
      if (typeof raw["headSha"] !== "string" || !HASH_HEX.test(raw["headSha"])) throw new Error("gate.opened.headSha must be 40 or 64 hex");
      checkOptionalString(raw, "summary");
      checkOptionalString(raw, "step", true);
      return raw;
    }
    case "gate.resolved": {
      if (!isNonEmptyString(raw["gateId"])) throw new Error("gate.resolved.gateId must be non-empty");
      if (typeof raw["decision"] !== "string" || !GATE_DECISIONS.includes(raw["decision"])) throw new Error("gate.resolved.decision is invalid");
      if (!isNonEmptyString(raw["actor"])) throw new Error("gate.resolved.actor must be non-empty");
      if (raw["authenticated"] !== true) throw new Error("gate.resolved.authenticated must be true");
      if (typeof raw["headSha"] !== "string" || !HASH_HEX.test(raw["headSha"])) throw new Error("gate.resolved.headSha must be 40 or 64 hex");
      checkOptionalString(raw, "reason");
      return raw;
    }
    case "question.asked": {
      if (!isNonEmptyString(raw["questionId"])) throw new Error("question.asked.questionId must be non-empty");
      if (!isNonEmptyString(raw["prompt"])) throw new Error("question.asked.prompt must be non-empty");
      if (raw["options"] !== void 0 && (!Array.isArray(raw["options"]) || !raw["options"].every((o) => typeof o === "string"))) {
        throw new Error("question.asked.options must be string[]");
      }
      checkOptionalString(raw, "step", true);
      return raw;
    }
    case "question.answered": {
      if (!isNonEmptyString(raw["questionId"])) throw new Error("question.answered.questionId must be non-empty");
      if (!isNonEmptyString(raw["answer"])) throw new Error("question.answered.answer must be non-empty");
      checkOptionalString(raw, "actor", true);
      checkOptionalString(raw, "text");
      return raw;
    }
    case "proposal.created": {
      if (typeof raw["id"] !== "string" || !PROPOSAL_ID.test(raw["id"])) throw new Error("proposal.created.id must be 12 lowercase hex");
      if (typeof raw["fingerprint"] !== "string" || !SHA256_HEX.test(raw["fingerprint"])) throw new Error("proposal.created.fingerprint must be 64 lowercase hex");
      if (typeof raw["origin"] !== "string" || !PROPOSAL_ORIGINS.includes(raw["origin"])) throw new Error("proposal.created.origin is invalid");
      if (typeof raw["repo"] !== "string" || !REPO_NAME.test(raw["repo"])) throw new Error("proposal.created.repo must be owner/repo");
      if (!isNonEmptyString(raw["key"])) throw new Error("proposal.created.key must be non-empty");
      for (const k of ["title", "why", "impact", "evidence", "body"]) {
        if (typeof raw[k] !== "string") throw new Error(`proposal.created.${k} must be a string`);
      }
      if (typeof raw["removal"] !== "boolean") throw new Error("proposal.created.removal must be boolean");
      if (raw["issues"] !== void 0) {
        const issues = raw["issues"];
        if (!Array.isArray(issues) || !issues.every(isPosInt) || new Set(issues).size !== issues.length) {
          throw new Error("proposal.created.issues must be distinct positive integers");
        }
      }
      if (raw["recurrenceOf"] !== void 0 && (typeof raw["recurrenceOf"] !== "string" || !PROPOSAL_ID.test(raw["recurrenceOf"]))) throw new Error("proposal.created.recurrenceOf must be 12 lowercase hex");
      return raw;
    }
    case "proposal.filed": {
      if (typeof raw["id"] !== "string" || !PROPOSAL_ID.test(raw["id"])) throw new Error("proposal.filed.id must be 12 lowercase hex");
      if (typeof raw["fingerprint"] !== "string" || !SHA256_HEX.test(raw["fingerprint"])) throw new Error("proposal.filed.fingerprint must be 64 lowercase hex");
      if (typeof raw["repo"] !== "string" || !REPO_NAME.test(raw["repo"])) throw new Error("proposal.filed.repo must be owner/repo");
      if (raw["issue"] !== null && !isPosInt(raw["issue"])) throw new Error("proposal.filed.issue must be a positive integer or null");
      if (!isNonEmptyString(raw["url"])) throw new Error("proposal.filed.url must be non-empty");
      return raw;
    }
    case "proposal.dismissed":
    case "proposal.undismissed": {
      if (typeof raw["id"] !== "string" || !PROPOSAL_ID.test(raw["id"])) throw new Error(`${event}.id must be 12 lowercase hex`);
      if (typeof raw["fingerprint"] !== "string" || !SHA256_HEX.test(raw["fingerprint"])) throw new Error(`${event}.fingerprint must be 64 lowercase hex`);
      checkOptionalString(raw, "reason");
      if (event === "proposal.dismissed" && raw["type"] !== void 0 && !DISMISS_TYPES.includes(raw["type"])) throw new Error(`proposal.dismissed.type must be one of ${DISMISS_TYPES.join(", ")}`);
      return raw;
    }
    case "proposal.linked": {
      if (typeof raw["id"] !== "string" || !PROPOSAL_ID.test(raw["id"])) throw new Error("proposal.linked.id must be 12 lowercase hex");
      if (typeof raw["fingerprint"] !== "string" || !SHA256_HEX.test(raw["fingerprint"])) throw new Error("proposal.linked.fingerprint must be 64 lowercase hex");
      if (typeof raw["repo"] !== "string" || !REPO_NAME.test(raw["repo"])) throw new Error("proposal.linked.repo must be owner/repo");
      if (!isPosInt(raw["issue"])) throw new Error("proposal.linked.issue must be a positive integer");
      checkOptionalString(raw, "url", true);
      return raw;
    }
    case "score.recorded": {
      if (!isNonEmptyString(raw["scorer"])) throw new Error("score.recorded.scorer must be non-empty");
      if (typeof raw["label"] !== "string") throw new Error("score.recorded.label must be a string");
      if (typeof raw["score"] !== "number" || !Number.isFinite(raw["score"])) throw new Error("score.recorded.score must be a finite number");
      if (typeof raw["passed"] !== "boolean") throw new Error("score.recorded.passed must be boolean");
      if (typeof raw["reason"] !== "string") throw new Error("score.recorded.reason must be a string");
      if (raw["repo"] !== null && (typeof raw["repo"] !== "string" || !REPO_NAME.test(raw["repo"]))) throw new Error("score.recorded.repo must be owner/repo or null");
      if (raw["issue"] !== null && !isPosInt(raw["issue"])) throw new Error("score.recorded.issue must be a positive integer or null");
      if (raw["pr"] !== null && !isPosInt(raw["pr"])) throw new Error("score.recorded.pr must be a positive integer or null");
      if (raw["job"] !== null && !isNonEmptyString(raw["job"])) throw new Error("score.recorded.job must be non-empty string or null");
      if (!Array.isArray(raw["sessions"]) || !raw["sessions"].every((s) => typeof s === "string")) throw new Error("score.recorded.sessions must be string[]");
      if (!isObject(raw["judge"]) || !isNonEmptyString(raw["judge"]["agent"]) || !isNonEmptyString(raw["judge"]["model"])) {
        throw new Error("score.recorded.judge must hold agent and model");
      }
      checkOptionalString(raw["judge"], "effort", true);
      if (raw["tokens"] !== null) {
        const t = raw["tokens"];
        if (!isObject(t) || !isNonNegInt(t["input"]) || !isNonNegInt(t["output"]) || !isNonNegInt(t["cacheWrite"])) {
          throw new Error("score.recorded.tokens must hold non-negative integer input, output, cacheWrite or be null");
        }
      }
      return raw;
    }
    case "run.escalated": {
      if (!isRisk(raw["fromRisk"]) || !isRisk(raw["toRisk"])) throw new Error("run.escalated.fromRisk/toRisk must be valid risks");
      if (riskRank(raw["toRisk"]) < riskRank(raw["fromRisk"]) || raw["toRisk"] === raw["fromRisk"] && raw["template"] === void 0) throw new Error("run.escalated cannot downgrade, or keep the same risk without another template");
      if (!isNonEmptyString(raw["reason"])) throw new Error("run.escalated.reason must be non-empty");
      if (raw["changedPaths"] !== void 0 && (!Array.isArray(raw["changedPaths"]) || !raw["changedPaths"].every((p) => typeof p === "string"))) {
        throw new Error("run.escalated.changedPaths must be string[]");
      }
      if (raw["template"] !== void 0 && !isNonEmptyString(raw["template"])) throw new Error("run.escalated.template must be non-empty");
      if (raw["planHash"] !== void 0 && !isPlanHash(raw["planHash"])) throw new Error("run.escalated.planHash must be 64 lowercase hex characters");
      if (raw["template"] !== void 0 && raw["planHash"] === void 0) throw new Error("run.escalated.template goes with its planHash");
      return raw;
    }
    case "pr.pushed": {
      if (!isPosInt(raw["pr"])) throw new Error("pr.pushed.pr must be a positive integer");
      if (typeof raw["headSha"] !== "string" || !HASH_HEX.test(raw["headSha"])) throw new Error("pr.pushed.headSha must be 40 or 64 hex");
      return raw;
    }
    case "run.ended": {
      if (!isNonEmptyString(raw["outcome"])) throw new Error("run.ended.outcome must be non-empty");
      checkOptionalString(raw, "reason");
      checkOptionalString(raw, "configFingerprint");
      if (raw["taskEvent"] !== void 0) validateTaskIndexEvent(raw["taskEvent"]);
      return raw;
    }
    default:
      throw new Error(`unknown journal event: ${event}`);
  }
}
function initialRunState(runId) {
  validateRunId(runId);
  return {
    runId,
    status: "open",
    lastSeq: 0,
    startedAt: null,
    endedAt: null,
    repo: null,
    issue: null,
    pr: null,
    prHead: null,
    branch: null,
    template: null,
    planHash: null,
    entry: null,
    risk: null,
    taskKeys: [],
    tracker: null,
    key: false,
    queued: false,
    retry: false,
    batch: null,
    jobId: null,
    agent: null,
    model: null,
    effort: null,
    models: null,
    sessionProvider: null,
    trigger: null,
    dedupKey: null,
    parentRunId: null,
    chainDepth: 0,
    chainOf: null,
    next: [],
    outcome: null,
    reason: null,
    steps: [],
    claim: { active: false, state: null, holder: null, generation: 0, acquiredAt: null, releasedAt: null, taskKeys: [], stage: null },
    artifacts: [],
    verdicts: [],
    gates: {},
    questions: {},
    proposals: {},
    scores: [],
    escalations: []
  };
}
function applyEvent(state, event) {
  if (event.seq !== state.lastSeq + 1) {
    throw new Error(`non-monotonic seq: expected ${state.lastSeq + 1}, got ${event.seq}`);
  }
  if (state.status === "ended") {
    throw new Error(`run ${state.runId}: already ended; cannot apply ${event.event}`);
  }
  if (event.event === "run.started") {
    if (state.lastSeq !== 0 || state.startedAt !== null) {
      throw new Error(`run ${state.runId}: run.started must be the first and only start event`);
    }
    const taskKeys = event.taskKeys ? normalizeTaskKeys(event.taskKeys, "run.started.taskKeys") : [];
    return {
      ...state,
      lastSeq: event.seq,
      startedAt: event.at,
      repo: event.repo,
      issue: event.issue ?? null,
      pr: event.pr ?? null,
      branch: event.branch ?? null,
      template: event.template,
      planHash: event.planHash ?? null,
      entry: event.entry ?? null,
      risk: event.risk,
      taskKeys,
      tracker: event.tracker ?? null,
      key: event.key === true,
      queued: event.queued === true,
      retry: event.retry === true,
      batch: event.batch ?? null,
      jobId: event.jobId ?? null,
      agent: event.agent ?? null,
      model: event.model ?? null,
      effort: event.effort ?? null,
      models: event.models ?? null,
      sessionProvider: event.sessionProvider ?? null,
      trigger: event.trigger ?? null,
      dedupKey: event.dedupKey ?? null,
      parentRunId: event.parentRunId ?? null,
      chainDepth: event.chainDepth ?? 0,
      chainOf: event.chainOf ?? null,
      next: event.next ?? []
    };
  }
  if (state.startedAt === null) {
    throw new Error(`run ${state.runId}: ${event.event} requires run.started first`);
  }
  switch (event.event) {
    case "step.started": {
      const nextStep = {
        step: event.step,
        kind: event.kind,
        status: "running",
        startedAt: event.at,
        endedAt: null,
        ...event.agent !== void 0 ? { agent: event.agent } : {},
        ...event.model !== void 0 ? { model: event.model } : {},
        ...event.effort !== void 0 ? { effort: event.effort } : {},
        ...event.skill !== void 0 ? { skill: event.skill } : {},
        ...event.branchPath !== void 0 ? { branchPath: [...event.branchPath] } : {},
        ...event.target !== void 0 ? { target: event.target } : {}
      };
      return { ...state, lastSeq: event.seq, steps: [...state.steps, nextStep] };
    }
    case "step.ended": {
      let idx = -1;
      for (let i = state.steps.length - 1; i >= 0; i--) {
        const s = state.steps[i];
        if (s && s.step === event.step && s.status === "running" && atPlace(s, event)) {
          idx = i;
          break;
        }
      }
      if (idx === -1) throw new Error(`run ${state.runId}: step.ended for ${event.step} with no running step`);
      const prev = state.steps[idx];
      const updated = {
        ...prev,
        status: event.outcome,
        endedAt: event.at,
        ...event.reason !== void 0 ? { reason: event.reason } : {},
        ...event.durationMs !== void 0 ? { durationMs: event.durationMs } : {},
        ...event.transition !== void 0 ? { transition: event.transition } : {},
        ...event.selectedIndex !== void 0 ? { selectedIndex: event.selectedIndex } : {},
        ...event.failure !== void 0 ? { failure: event.failure } : {},
        ...event.summary !== void 0 ? { summary: event.summary } : {},
        ...event.filed !== void 0 ? { filed: event.filed } : {}
      };
      const steps = [...state.steps.slice(0, idx), updated, ...state.steps.slice(idx + 1)];
      return { ...state, lastSeq: event.seq, steps };
    }
    case "claim.acquired": {
      if (state.claim.active) throw new Error(`run ${state.runId}: claim already active at generation ${state.claim.generation}`);
      if (event.generation !== state.claim.generation + 1) {
        throw new Error(`run ${state.runId}: claim generation must be ${state.claim.generation + 1}, got ${event.generation}`);
      }
      const claimKeys = event.taskKeys ? normalizeTaskKeys(event.taskKeys, "claim.acquired.taskKeys") : [];
      const mergedTaskKeys = [.../* @__PURE__ */ new Set([...state.taskKeys, ...claimKeys])];
      return {
        ...state,
        lastSeq: event.seq,
        taskKeys: mergedTaskKeys,
        claim: {
          active: true,
          state: "taking",
          holder: event.holder,
          generation: event.generation,
          acquiredAt: event.at,
          releasedAt: null,
          taskKeys: claimKeys,
          stage: null
        }
      };
    }
    case "claim.taken": {
      if (!state.claim.active || state.claim.state !== "taking") throw new Error(`run ${state.runId}: no claim taking to record taken`);
      if (event.generation !== state.claim.generation) {
        throw new Error(`run ${state.runId}: stale claim taken generation ${event.generation}, current is ${state.claim.generation}`);
      }
      return { ...state, lastSeq: event.seq, claim: { ...state.claim, state: "taken" } };
    }
    case "claim.released": {
      if (!state.claim.active) throw new Error(`run ${state.runId}: no active claim to release`);
      if (event.generation !== state.claim.generation) {
        throw new Error(`run ${state.runId}: stale claim release generation ${event.generation}, current is ${state.claim.generation}`);
      }
      return {
        ...state,
        lastSeq: event.seq,
        claim: {
          ...state.claim,
          active: false,
          releasedAt: event.at,
          stage: event.stage ?? null
        }
      };
    }
    case "artifact.recorded": {
      const artifact = {
        id: event.id,
        name: event.name,
        kind: event.kind,
        sha256: event.sha256,
        bytes: event.bytes,
        path: event.path,
        recordedAt: event.at,
        ...event.step !== void 0 ? { step: event.step } : {}
      };
      return { ...state, lastSeq: event.seq, artifacts: [...state.artifacts, artifact] };
    }
    case "verdict.recorded": {
      const verdict = {
        step: event.step,
        reviewer: event.reviewer,
        verdict: event.verdict,
        ...event.reason ? { reason: event.reason } : {},
        treeSha: event.treeSha,
        baseSha: event.baseSha,
        ...event.headSha !== void 0 ? { headSha: event.headSha } : {},
        ruleHash: event.ruleHash,
        recordedAt: event.at,
        ...event.vendor !== void 0 ? { vendor: event.vendor } : {},
        ...event.findings !== void 0 ? { findings: { ...event.findings } } : {},
        ...event.raised !== void 0 ? { raised: { ...event.raised } } : {},
        ...event.artifactId !== void 0 ? { artifactId: event.artifactId } : {},
        ...event.durationMs !== void 0 ? { durationMs: event.durationMs } : {}
      };
      return { ...state, lastSeq: event.seq, verdicts: [...state.verdicts, verdict] };
    }
    case "gate.opened": {
      if (Object.hasOwn(state.gates, event.gateId)) {
        throw new Error(`run ${state.runId}: gate ${event.gateId} already exists`);
      }
      const gate = {
        gateId: event.gateId,
        kind: event.kind,
        status: "open",
        headSha: event.headSha,
        openedAt: event.at,
        resolvedAt: null,
        ...event.summary !== void 0 ? { summary: event.summary } : {},
        ...event.step !== void 0 ? { step: event.step } : {}
      };
      return { ...state, lastSeq: event.seq, gates: { ...state.gates, [event.gateId]: gate } };
    }
    case "gate.resolved": {
      const existing = Object.hasOwn(state.gates, event.gateId) ? state.gates[event.gateId] : void 0;
      if (!existing) throw new Error(`run ${state.runId}: gate ${event.gateId} not found`);
      if (existing.status !== "open") throw new Error(`run ${state.runId}: gate ${event.gateId} is already resolved`);
      if (!event.authenticated) throw new Error(`run ${state.runId}: gate ${event.gateId} requires authenticated owner`);
      if (event.headSha !== existing.headSha) {
        throw new Error(`run ${state.runId}: gate ${event.gateId} headSha mismatch (${event.headSha} !== ${existing.headSha})`);
      }
      const resolved = {
        ...existing,
        status: "resolved",
        resolvedAt: event.at,
        decision: event.decision,
        actor: event.actor,
        authenticated: true,
        ...event.reason !== void 0 ? { reason: event.reason } : {}
      };
      return { ...state, lastSeq: event.seq, gates: { ...state.gates, [event.gateId]: resolved } };
    }
    case "question.asked": {
      if (Object.hasOwn(state.questions, event.questionId)) {
        throw new Error(`run ${state.runId}: question ${event.questionId} already exists`);
      }
      const q = {
        questionId: event.questionId,
        prompt: event.prompt,
        status: "open",
        askedAt: event.at,
        answeredAt: null,
        ...event.options !== void 0 ? { options: [...event.options] } : {},
        ...event.step !== void 0 ? { step: event.step } : {}
      };
      return { ...state, lastSeq: event.seq, questions: { ...state.questions, [event.questionId]: q } };
    }
    case "question.answered": {
      const existing = Object.hasOwn(state.questions, event.questionId) ? state.questions[event.questionId] : void 0;
      if (!existing) throw new Error(`run ${state.runId}: question ${event.questionId} not found`);
      if (existing.status !== "open") throw new Error(`run ${state.runId}: question ${event.questionId} is already answered`);
      const answered = {
        ...existing,
        status: "answered",
        answeredAt: event.at,
        answer: event.answer,
        ...event.actor !== void 0 ? { actor: event.actor } : {},
        ...event.text !== void 0 ? { text: event.text } : {}
      };
      return { ...state, lastSeq: event.seq, questions: { ...state.questions, [event.questionId]: answered } };
    }
    case "proposal.created": {
      const before = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : void 0;
      if (before && !(before.status === "dismissed" && dismissalReturns(before.dismissType) && event.recurrenceOf === before.id)) {
        return { ...state, lastSeq: event.seq };
      }
      const proposal = {
        id: event.id,
        fingerprint: event.fingerprint,
        origin: event.origin,
        repo: event.repo,
        key: event.key,
        ...event.issues !== void 0 ? { issues: [...event.issues] } : {},
        title: event.title,
        why: event.why,
        impact: event.impact,
        evidence: event.evidence,
        removal: event.removal,
        body: event.body,
        ...event.recurrenceOf !== void 0 ? { recurrenceOf: event.recurrenceOf } : {},
        status: "open",
        createdAt: event.at,
        updatedAt: event.at
      };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: proposal } };
    }
    case "proposal.filed": {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : void 0;
      const filed = existing ? { ...existing, status: "filed", filedAt: event.at, updatedAt: event.at, issue: event.issue, url: event.url } : { id: event.id, fingerprint: event.fingerprint, repo: event.repo, status: "filed", createdAt: event.at, updatedAt: event.at, filedAt: event.at, issue: event.issue, url: event.url };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: filed } };
    }
    case "proposal.dismissed": {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : void 0;
      const dismissed = existing ? {
        ...existing,
        status: "dismissed",
        dismissedAt: event.at,
        updatedAt: event.at,
        dismissType: event.type ?? "wontfix",
        ...event.reason !== void 0 ? { dismissReason: event.reason } : {}
      } : {
        id: event.id,
        fingerprint: event.fingerprint,
        status: "dismissed",
        createdAt: event.at,
        updatedAt: event.at,
        dismissedAt: event.at,
        ...event.type !== void 0 ? { dismissType: event.type } : {},
        ...event.reason !== void 0 ? { dismissReason: event.reason } : {}
      };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: dismissed } };
    }
    case "proposal.undismissed": {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : void 0;
      if (!existing || existing.status !== "dismissed") {
        return { ...state, lastSeq: event.seq };
      }
      const reopened = { ...existing, status: "open", updatedAt: event.at };
      delete reopened.dismissedAt;
      delete reopened.dismissType;
      delete reopened.dismissReason;
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: reopened } };
    }
    case "proposal.linked": {
      const existing = Object.hasOwn(state.proposals, event.fingerprint) ? state.proposals[event.fingerprint] : void 0;
      const linked = existing ? {
        ...existing,
        issue: event.issue,
        updatedAt: event.at,
        ...event.url !== void 0 ? { url: event.url } : {}
      } : {
        id: event.id,
        fingerprint: event.fingerprint,
        repo: event.repo,
        status: "open",
        createdAt: event.at,
        updatedAt: event.at,
        issue: event.issue,
        ...event.url !== void 0 ? { url: event.url } : {}
      };
      return { ...state, lastSeq: event.seq, proposals: { ...state.proposals, [event.fingerprint]: linked } };
    }
    case "score.recorded": {
      const score = {
        at: event.at,
        scorer: event.scorer,
        label: event.label,
        score: event.score,
        passed: event.passed,
        reason: event.reason,
        repo: event.repo,
        issue: event.issue,
        pr: event.pr,
        job: event.job,
        sessions: [...event.sessions],
        judge: { ...event.judge },
        tokens: event.tokens ? { ...event.tokens } : null
      };
      return { ...state, lastSeq: event.seq, scores: [...state.scores, score] };
    }
    case "run.escalated": {
      if (event.fromRisk !== state.risk) {
        throw new Error(`run ${state.runId}: escalation fromRisk ${event.fromRisk} does not match current risk ${String(state.risk)}`);
      }
      if (riskRank(event.toRisk) < riskRank(event.fromRisk) || event.toRisk === event.fromRisk && (event.template === void 0 || event.template === state.template)) {
        throw new Error(`run ${state.runId}: escalation cannot downgrade ${event.fromRisk} -> ${event.toRisk}, or keep both its risk and its template`);
      }
      const esc = {
        fromRisk: event.fromRisk,
        toRisk: event.toRisk,
        reason: event.reason,
        at: event.at,
        ...event.changedPaths !== void 0 ? { changedPaths: [...event.changedPaths] } : {},
        ...event.template !== void 0 ? { template: event.template } : {},
        ...event.planHash !== void 0 ? { planHash: event.planHash } : {}
      };
      return {
        ...state,
        lastSeq: event.seq,
        risk: event.toRisk,
        template: event.template ?? state.template,
        planHash: event.planHash ?? state.planHash,
        escalations: [...state.escalations, esc]
      };
    }
    case "pr.pushed": {
      if (state.pr !== null && state.pr !== event.pr) throw new Error(`run ${state.runId}: pull request ${event.pr} is not the run's, ${state.pr}`);
      return { ...state, lastSeq: event.seq, pr: event.pr, prHead: event.headSha };
    }
    case "run.ended": {
      return {
        ...state,
        lastSeq: event.seq,
        status: "ended",
        endedAt: event.at,
        outcome: event.outcome,
        reason: event.reason ?? null
      };
    }
  }
}
function reduceRun(runId, events) {
  let state = initialRunState(runId);
  for (const event of events) {
    validateJournalEvent(event);
    state = applyEvent(state, event);
  }
  return state;
}
function isBlankSlice(buf, start, end) {
  for (let i = start; i < end; i++) {
    const b = buf[i];
    if (b !== 32 && b !== 9 && b !== 13) return false;
  }
  return true;
}
function readJournal(runId, opts = {}) {
  validateRunId(runId);
  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) return { events: [], recoveredTail: false, validBytes: 0, needsNewline: false };
  const file = join(dir, "journal.jsonl");
  const buf = readRegularBuffer(file);
  if (buf === null || buf.length === 0) return { events: [], recoveredTail: false, validBytes: 0, needsNewline: false };
  const events = [];
  let state = initialRunState(runId);
  let validBytes = 0;
  let recoveredTail = false;
  let needsNewline = false;
  let pos = 0;
  let lineNum = 0;
  while (pos < buf.length) {
    lineNum++;
    const nl = buf.indexOf(10, pos);
    const terminated = nl !== -1;
    const end = terminated ? nl : buf.length;
    if (isBlankSlice(buf, pos, end)) {
      if (terminated) validBytes = end + 1;
      pos = terminated ? end + 1 : buf.length;
      continue;
    }
    const text = buf.subarray(pos, end).toString("utf8");
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      if (!terminated && e instanceof SyntaxError) {
        recoveredTail = true;
        break;
      }
      throw new Error(`${file}:${lineNum}: invalid JSON (${e.message})`);
    }
    const ev = validateJournalEvent(parsed);
    state = applyEvent(state, ev);
    events.push(ev);
    if (terminated) {
      validBytes = end + 1;
      pos = end + 1;
    } else {
      validBytes = buf.length;
      needsNewline = true;
      pos = buf.length;
    }
  }
  return { events, recoveredTail, validBytes, needsNewline };
}
function appendEventLocked(runId, payload, opts = {}) {
  const dir = join(runsRoot(opts.env), runId);
  const file = join(dir, "journal.jsonl");
  const { events, recoveredTail, validBytes, needsNewline } = readJournal(runId, opts);
  const current = reduceRun(runId, events);
  const at = opts.at ?? (/* @__PURE__ */ new Date()).toISOString();
  const candidate = validateJournalEvent({ ...payload, seq: current.lastSeq + 1, at });
  const nextState = applyEvent(current, candidate);
  if (recoveredTail) {
    const fd = openSync(file, constants.O_RDWR | NOFOLLOW | NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
      ftruncateSync(fd, validBytes);
    } finally {
      closeSync(fd);
    }
  }
  const prefix = !recoveredTail && needsNewline ? "\n" : "";
  appendRegularText(file, `${prefix}${JSON.stringify(candidate)}
`);
  return { event: candidate, state: nextState };
}
function appendEvent(runId, payload, opts = {}) {
  validateRunId(runId);
  const at = opts.at ?? (/* @__PURE__ */ new Date()).toISOString();
  validateJournalEvent({ ...payload, seq: 1, at });
  if (payload.event === "run.started" && payload.parentRunId === runId) throw new Error(`run ${runId}: run.started.parentRunId names the run itself`);
  const create = payload.event === "run.started";
  const dir = assertContainedDir(runsRoot(opts.env), [runId], create);
  if (dir === null) throw new Error(`run ${runId}: ${payload.event} requires run.started first`);
  return withLock(join(dir, "journal.jsonl.lock"), () => {
    const { fence } = opts;
    if (fence) {
      const now = readTaskGeneration(fence.keys, opts, fence.only);
      const lost = now.unreadable.filter((r) => !fence.unreadable.includes(r));
      if (lost.length) throw new Error(`run ${runId}: ${payload.event} refused: run journal(s) ${lost.join(", ")} unreadable`);
      if (now.generation !== fence.generation) throw new Error(`run ${runId}: ${payload.event} refused: stale claim generation ${fence.generation} of ${fence.keys.join(", ")}, now ${now.generation}`);
    }
    return appendEventLocked(runId, payload, { ...opts, at }).event;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}
function recordArtifact(runId, input, opts = {}) {
  validateRunId(runId);
  if (!isSafeBasename(input.name)) throw new Error(`invalid artifact name: ${String(input.name)}`);
  if (!isNonEmptyString(input.kind)) throw new Error("artifact kind must be non-empty");
  const id = input.id ?? `art-${randomUUID().slice(0, 12)}`;
  if (!isArtifactId(id)) throw new Error(`invalid artifact id: ${String(id)}`);
  if (input.step !== void 0 && !isNonEmptyString(input.step)) throw new Error("artifact step must be non-empty");
  const at = opts.at ?? (/* @__PURE__ */ new Date()).toISOString();
  if (!isValidIsoTimestamp(at)) throw new Error("at must be a valid ISO-8601 timestamp");
  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) throw new Error(`run ${runId}: does not exist`);
  const { buf } = readBoundedRegularFile(input.sourcePath, MAX_ARTIFACT_BYTES);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const destName = `${sha256}-${input.name}`;
  const relPath = `artifacts/${destName}`;
  return withLock(join(dir, "journal.jsonl.lock"), () => {
    const { events } = readJournal(runId, opts);
    const state = reduceRun(runId, events);
    if (state.startedAt === null) throw new Error(`run ${runId}: run has not started`);
    if (state.status !== "open") throw new Error(`run ${runId}: run is already ended`);
    const artDir = assertContainedDir(root, [runId, "artifacts"], true);
    const dest = join(artDir, destName);
    const tmp = join(artDir, `.tmp-${process.pid}-${randomUUID()}`);
    let tmpCreated = false;
    try {
      const tmpFd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW | NONBLOCK, 384);
      tmpCreated = true;
      try {
        if (!fstatSync(tmpFd).isFile()) throw new Error(`${tmp}: not a regular file`);
        writeFileSync(tmpFd, buf);
        fchmodSync(tmpFd, 256);
      } finally {
        closeSync(tmpFd);
      }
      try {
        linkSync(tmp, dest);
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        const { buf: existing, stat: existingStat } = readBoundedRegularFile(dest, MAX_ARTIFACT_BYTES);
        if ((existingStat.mode & 511) !== 256) {
          throw new Error(`${dest}: existing artifact permissions are not immutable 0400`);
        }
        if (existingStat.nlink !== 1) {
          throw new Error(`${dest}: existing artifact has unexpected hard link count ${existingStat.nlink}`);
        }
        if (typeof process.getuid === "function" && existingStat.uid !== process.getuid()) {
          throw new Error(`${dest}: existing artifact is not owned by the current user`);
        }
        const existingSha = createHash("sha256").update(existing).digest("hex");
        if (existingSha !== sha256) {
          throw new Error(`${dest}: existing artifact digest mismatch`);
        }
      }
    } finally {
      if (tmpCreated) rmSync(tmp, { force: true });
    }
    const { event } = appendEventLocked(
      runId,
      {
        event: "artifact.recorded",
        id,
        name: input.name,
        kind: input.kind,
        sha256,
        bytes: buf.length,
        path: relPath,
        ...input.step !== void 0 ? { step: input.step } : {}
      },
      { ...opts, at }
    );
    return { event, artifactPath: dest };
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}
class ArtifactRefused extends Error {
}
function readArtifact(runId, id, opts = {}) {
  const { events } = readJournal(runId, opts);
  if (!events.length) throw new ArtifactRefused(`run ${runId}: not found`);
  const artifact = reduceRun(runId, events).artifacts.find((a) => a.id === id);
  if (!artifact) throw new ArtifactRefused(`run ${runId}: no artifact ${id}`);
  const dir = assertContainedDir(runsRoot(opts.env), [runId, "artifacts"], false);
  const file = dir === null ? null : join(dir, basename(artifact.path));
  if (file === null || !lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new ArtifactRefused(`run ${runId}: artifact ${id} is gone, a link or not a regular file`);
  const { buf } = readBoundedRegularFile(file, MAX_ARTIFACT_BYTES);
  if (buf.length !== artifact.bytes || createHash("sha256").update(buf).digest("hex") !== artifact.sha256) throw new ArtifactRefused(`run ${runId}: artifact ${id} changed since it was recorded`);
  return buf;
}
function effectiveClaimKeys(run) {
  return run.claim.taskKeys.length > 0 ? run.claim.taskKeys : run.taskKeys;
}
function taskGeneration(runs, keys) {
  return runs.filter((r) => effectiveClaimKeys(r).some((k) => keys.includes(k))).reduce((n, r) => n + r.claim.generation, 0);
}
function readTaskGeneration(keys, opts, only) {
  const root = runsRoot(opts.env);
  const checked = assertContainedDir(root, [], false);
  if (checked === null) return { generation: 0, unreadable: [] };
  const runs = [];
  const unreadable = [];
  for (const entry of readdirSync(checked, { withFileTypes: true })) {
    if (!only(entry.name) || !entry.isSymbolicLink() && !entry.isDirectory()) continue;
    try {
      if (entry.isSymbolicLink()) throw new Error("run directory is a symbolic link");
      const dir = assertContainedDir(root, [validateRunId(entry.name)], false);
      if (dir === null) continue;
      const read = () => readJournal(entry.name, opts);
      let journal = read();
      if (journal.recoveredTail) journal = withLock(join(dir, "journal.jsonl.lock"), read, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
      runs.push(reduceRun(entry.name, journal.events));
    } catch {
      unreadable.push(entry.name);
    }
  }
  return { generation: taskGeneration(runs, keys), unreadable };
}
function acquireClaim(runId, input, opts = {}) {
  validateRunId(runId);
  if (!isNonEmptyString(input.holder)) throw new Error("claim holder must be non-empty");
  const taskKeys = input.taskKeys !== void 0 ? normalizeTaskKeys(input.taskKeys, "taskKeys") : [];
  const root = runsRoot(opts.env);
  const existingDir = assertContainedDir(root, [runId], false);
  const derivedRepo = input.repo ?? taskKeys[0]?.split("#")[0];
  if (existingDir === null && (!derivedRepo || !REPO_NAME.test(derivedRepo))) {
    throw new Error("acquireClaim on a new run requires repo or a valid owner/repo#n taskKey");
  }
  const dir = existingDir ?? assertContainedDir(root, [runId], true);
  return withLock(join(dir, "journal.jsonl.lock"), () => {
    const { events } = readJournal(runId, opts);
    let state = reduceRun(runId, events);
    if (events.length === 0) {
      if (!derivedRepo || !REPO_NAME.test(derivedRepo)) {
        throw new Error("acquireClaim on a new run requires repo or a valid owner/repo#n taskKey");
      }
      state = appendEventLocked(
        runId,
        {
          event: "run.started",
          repo: derivedRepo,
          template: input.template ?? "builtin/build",
          risk: input.risk ?? "routine",
          ...input.issue !== void 0 ? { issue: input.issue } : {},
          ...input.pr !== void 0 ? { pr: input.pr } : {},
          ...input.branch !== void 0 ? { branch: input.branch } : {},
          ...taskKeys.length > 0 ? { taskKeys } : {},
          ...input.jobId !== void 0 ? { jobId: input.jobId } : {}
        },
        opts
      ).state;
    }
    const { event } = appendEventLocked(
      runId,
      {
        event: "claim.acquired",
        holder: input.holder,
        generation: state.claim.generation + 1,
        ...taskKeys.length > 0 ? { taskKeys } : {},
        ...input.reason !== void 0 ? { reason: input.reason } : {}
      },
      opts
    );
    return event;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}
function releaseClaim(runId, input = {}, opts = {}) {
  validateRunId(runId);
  const dir = assertContainedDir(runsRoot(opts.env), [runId], false);
  if (dir === null) throw new Error(`run ${runId}: does not exist`);
  return withLock(join(dir, "journal.jsonl.lock"), () => {
    const { events } = readJournal(runId, opts);
    const state = reduceRun(runId, events);
    if (!state.claim.active) throw new Error(`run ${runId}: no active claim`);
    if (input.generation !== void 0 && input.generation !== state.claim.generation) {
      throw new Error(`run ${runId}: stale claim release generation ${input.generation}, current is ${state.claim.generation}`);
    }
    const { event } = appendEventLocked(
      runId,
      {
        event: "claim.released",
        generation: state.claim.generation,
        ...input.holder !== void 0 ? { holder: input.holder } : {},
        ...input.reason !== void 0 ? { reason: input.reason } : {},
        ...input.summary !== void 0 ? { summary: input.summary } : {},
        ...input.stage !== void 0 ? { stage: input.stage } : {}
      },
      opts
    );
    if (input.endRun === true) {
      appendEventLocked(
        runId,
        {
          event: "run.ended",
          outcome: input.outcome ?? "released",
          ...input.reason !== void 0 ? { reason: input.reason } : {}
        },
        opts
      );
    }
    return event;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}
function listRuns(opts = {}) {
  const root = runsRoot(opts.env);
  const checked = assertContainedDir(root, [], false);
  if (checked === null) return { runs: [], unreadable: [] };
  const entries = readdirSync(checked, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const runs = [];
  const unreadable = [];
  for (const entry of entries) {
    if (opts.only && !opts.only(entry.name)) continue;
    if (entry.isSymbolicLink()) {
      unreadable.push({ runId: entry.name, error: "run directory is a symbolic link" });
      continue;
    }
    if (!entry.isDirectory()) continue;
    try {
      validateRunId(entry.name);
      const { events } = readJournal(entry.name, opts);
      runs.push(reduceRun(entry.name, events));
    } catch (e) {
      unreadable.push({ runId: entry.name, error: e.message });
    }
  }
  return { runs, unreadable };
}
function activeClaims(opts = {}) {
  const { runs, unreadable } = listRuns(opts);
  const claimedRuns = runs.filter((r) => r.status === "open" && r.claim.active && r.claim.acquiredAt !== null && r.claim.holder !== null);
  const claims = {};
  for (const run of claimedRuns) {
    const candidate = {
      at: run.claim.acquiredAt,
      runId: run.runId,
      generation: run.claim.generation,
      holder: run.claim.holder
    };
    for (const k of effectiveClaimKeys(run)) {
      const prev = Object.hasOwn(claims, k) ? claims[k] : void 0;
      if (!prev) {
        claims[k] = candidate;
      } else {
        const candMs = Date.parse(candidate.at);
        const prevMs = Date.parse(prev.at);
        if (candMs > prevMs || candMs === prevMs && candidate.runId > prev.runId) {
          claims[k] = candidate;
        }
      }
    }
  }
  return { claims, runs: claimedRuns, all: runs, unreadable };
}
function readFoldedMarkers(file) {
  const buf = readRegularBuffer(file);
  if (buf === null) return { tasksSeq: 0, scoresSeq: 0, proposalsSeq: 0 };
  const parsed = JSON.parse(buf.toString("utf8"));
  if (!isObject(parsed)) throw new Error(`${file}: not a JSON object`);
  const num = (k) => {
    const v = parsed[k];
    return isNonNegInt(v) ? v : 0;
  };
  return { tasksSeq: num("tasksSeq"), scoresSeq: num("scoresSeq"), proposalsSeq: num("proposalsSeq") };
}
function writeFoldedMarkersAtomic(file, markers) {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  let tmpCreated = false;
  let renamed = false;
  try {
    const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW | NONBLOCK, 384);
    tmpCreated = true;
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${tmp}: not a regular file`);
      writeFileSync(fd, `${JSON.stringify(markers, null, 2)}
`);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
    renamed = true;
  } finally {
    if (tmpCreated && !renamed) rmSync(tmp, { force: true });
  }
}
function recoverJsonlIndex(file) {
  const buf = readRegularBuffer(file);
  if (buf === null || buf.length === 0) return { seen: /* @__PURE__ */ new Set(), needsNewline: false };
  const seen = /* @__PURE__ */ new Set();
  let validBytes = 0;
  let recoveredTail = false;
  let needsNewline = false;
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos);
    const terminated = nl !== -1;
    const end = terminated ? nl : buf.length;
    if (isBlankSlice(buf, pos, end)) {
      if (terminated) validBytes = end + 1;
      pos = terminated ? end + 1 : buf.length;
      continue;
    }
    const text = buf.subarray(pos, end).toString("utf8").trim();
    try {
      JSON.parse(text);
    } catch (e) {
      if (!terminated && e instanceof SyntaxError) {
        recoveredTail = true;
        break;
      }
      throw new Error(`${file}: invalid JSON line (${e.message})`);
    }
    seen.add(text);
    if (terminated) {
      validBytes = end + 1;
      pos = end + 1;
    } else {
      validBytes = buf.length;
      needsNewline = true;
      pos = buf.length;
    }
  }
  if (recoveredTail) {
    const fd = openSync(file, constants.O_RDWR | NOFOLLOW | NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
      ftruncateSync(fd, validBytes);
    } finally {
      closeSync(fd);
    }
  }
  return { seen, needsNewline: !recoveredTail && needsNewline };
}
function existingLinesSet(file) {
  const buf = readRegularBuffer(file);
  if (buf === null) return /* @__PURE__ */ new Set();
  return new Set(buf.toString("utf8").split("\n").map((l) => l.trim()).filter(Boolean));
}
function existingScoreKeys(file) {
  const keys = /* @__PURE__ */ new Set();
  const buf = readRegularBuffer(file);
  if (buf === null) return keys;
  for (const line of buf.toString("utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed);
      if (typeof row.scorer !== "string") continue;
      const runKey = typeof row.job === "string" ? row.job : Array.isArray(row.sessions) ? row.sessions.join(" ") : "";
      keys.add(`${runKey}\0${row.scorer}`);
    } catch {
    }
  }
  return keys;
}
function foldRunToIndexes(runId, opts = {}) {
  validateRunId(runId);
  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) return { tasks: 0, scores: 0, proposals: 0 };
  const waitMs = opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS;
  const { events } = readJournal(runId, opts);
  reduceRun(runId, events);
  const markersFile = join(dir, "folded.json");
  const prev = readFoldedMarkers(markersFile);
  const taskItems = [];
  const scoreItems = [];
  const proposalItems = [];
  for (const ev of events) {
    if (ev.event === "run.ended" && ev.taskEvent !== void 0 && ev.seq > prev.tasksSeq) {
      taskItems.push({ seq: ev.seq, row: ev.taskEvent });
    } else if (ev.event === "score.recorded" && ev.seq > prev.scoresSeq) {
      const row = {
        at: ev.at,
        scorer: ev.scorer,
        label: ev.label,
        score: ev.score,
        passed: ev.passed,
        reason: ev.reason,
        repo: ev.repo,
        issue: ev.issue,
        pr: ev.pr,
        job: ev.job,
        sessions: [...ev.sessions],
        judge: { ...ev.judge },
        tokens: ev.tokens ? { ...ev.tokens } : null
      };
      scoreItems.push({ seq: ev.seq, row });
    } else if ((ev.event === "proposal.created" || ev.event === "proposal.dismissed" || ev.event === "proposal.undismissed" || ev.event === "proposal.filed" || ev.event === "proposal.linked") && ev.seq > prev.proposalsSeq) {
      const { seq: _seq, ...rest } = ev;
      proposalItems.push({ seq: ev.seq, row: rest });
    }
  }
  const baseState = stateFolder(opts.env);
  let tasksAdded = 0;
  let scoresAdded = 0;
  let proposalsAdded = 0;
  let nextTasksSeq = prev.tasksSeq;
  if (taskItems.length > 0) {
    const tasksFile = join(baseState, "watcher", "tasks.jsonl");
    mkdirSync(dirname(tasksFile), { recursive: true, mode: 448 });
    withLock(`${tasksFile}.lock`, () => {
      const seen = existingLinesSet(tasksFile);
      for (const item of taskItems) {
        const serialized = JSON.stringify(item.row);
        if (!seen.has(serialized)) {
          appendRegularText(tasksFile, `
${serialized}`);
          seen.add(serialized);
          tasksAdded++;
        }
        nextTasksSeq = Math.max(nextTasksSeq, item.seq);
      }
    }, waitMs);
  }
  let nextScoresSeq = prev.scoresSeq;
  if (scoreItems.length > 0) {
    const scoresFile = join(baseState, "scores.jsonl");
    mkdirSync(dirname(scoresFile), { recursive: true, mode: 448 });
    withLock(`${scoresFile}.lock`, () => {
      const seen = existingScoreKeys(scoresFile);
      for (const item of scoreItems) {
        const key = `${item.row.job ?? item.row.sessions.join(" ")}\0${item.row.scorer}`;
        if (!seen.has(key)) {
          appendRegularText(scoresFile, `
${JSON.stringify(item.row)}`);
          seen.add(key);
          scoresAdded++;
        }
        nextScoresSeq = Math.max(nextScoresSeq, item.seq);
      }
    }, waitMs);
  }
  let nextProposalsSeq = prev.proposalsSeq;
  if (proposalItems.length > 0) {
    const proposalsFile = join(baseState, "watcher", "proposals.jsonl");
    mkdirSync(dirname(proposalsFile), { recursive: true, mode: 448 });
    withLock(`${proposalsFile}.lock`, () => {
      const { seen, needsNewline } = recoverJsonlIndex(proposalsFile);
      const batch = [];
      for (const item of proposalItems) {
        const serialized = JSON.stringify(item.row);
        if (!seen.has(serialized)) {
          batch.push(serialized);
          seen.add(serialized);
          proposalsAdded++;
        }
        nextProposalsSeq = Math.max(nextProposalsSeq, item.seq);
      }
      if (batch.length > 0) {
        const prefix = needsNewline ? "\n" : "";
        appendRegularText(proposalsFile, `${prefix}${batch.join("\n")}
`);
      }
    }, waitMs);
  }
  if (nextTasksSeq > prev.tasksSeq || nextScoresSeq > prev.scoresSeq || nextProposalsSeq > prev.proposalsSeq) {
    withLock(join(dir, "journal.jsonl.lock"), () => {
      const latest = readFoldedMarkers(markersFile);
      writeFoldedMarkersAtomic(markersFile, {
        tasksSeq: Math.max(latest.tasksSeq, nextTasksSeq),
        scoresSeq: Math.max(latest.scoresSeq, nextScoresSeq),
        proposalsSeq: Math.max(latest.proposalsSeq, nextProposalsSeq)
      });
    }, waitMs);
  }
  return { tasks: tasksAdded, scores: scoresAdded, proposals: proposalsAdded };
}
export {
  ArtifactRefused,
  DEDUP_KEY,
  DEFAULT_LOCK_WAIT_MS,
  DISMISS_TYPES,
  MAX_ARTIFACT_BYTES,
  MAX_CHAIN_DEPTH,
  MAX_FILED,
  MAX_SUMMARY,
  STAGES,
  TRIGGER_NAME,
  WORKER_FAILURES,
  acquireClaim,
  activeClaims,
  appendEvent,
  applyEvent,
  artifactsDir,
  atPlace,
  checkFiled,
  checkSummary,
  dismissalReturns,
  effectiveClaimKeys,
  foldRunToIndexes,
  initialRunState,
  isStage,
  isValidIsoTimestamp,
  journalPath,
  listRuns,
  normalizeTaskKey,
  readArtifact,
  readJournal,
  readTaskGeneration,
  recordArtifact,
  reduceRun,
  releaseClaim,
  runDir,
  runsRoot,
  taskGeneration,
  validateJournalEvent,
  validateRunId
};
