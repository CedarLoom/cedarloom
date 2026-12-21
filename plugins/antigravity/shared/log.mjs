import { copyFileSync, readdirSync, readFileSync, statSync, truncateSync, unlinkSync } from "node:fs";
import { join } from "node:path";
const LEVELS = ["off", "error", "warn", "info", "debug"];
const writes = (threshold, level) => LEVELS.indexOf(level) <= LEVELS.indexOf(threshold);
const LINE = /^(\d{4}-\d\d-\d\dT\S+) (error|warn|info|debug) (.*)$/;
const KEYED = /^([^:]+): (.*)$/;
const REF = /(?:^|\s)([A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+){1,2}(?:#\d+)?)(?=\s|$)/;
function parsed(line) {
  const [, at = "", level = "", text = ""] = LINE.exec(line) ?? [];
  if (!level || Number.isNaN(Date.parse(at))) return null;
  const [, key = "", said = ""] = KEYED.exec(text) ?? [];
  return { at, level, text, key, said };
}
const REASONS = [
  ["blocked", /^blocked by /],
  ["starts after", /^starts after /],
  ["red branch", /^waits for the fix of /],
  ["rate limit", /rate limit|GitHub budget/],
  ["paused", /paused/],
  ["conflict follow-up", /a conflict follow-up runs/],
  ["machine", /^(?:memory|load|disk): |^.*machine incident/],
  ["usage", /; (?:usage-[\w-]+|model-window|account): |usage room/],
  ["worker cap", /^.*worker cap|^ceiling: /],
  ["limit", /max\w+|limit/]
];
const HELD = /^(?:(?:(?:follow-up |fix |due, |wait: no valid verdicts at \w+: .+?, review follow-up )?held|not picked|red at \w+(?: \(.*?\))?, merges held, the fix waits): |red at \w+(?: \(.*?\))?, merges held, the fix (?=waits for the fix of ))(.+?)(?:, behind [^,]+)?$/;
function holdTracker() {
  const last = /* @__PURE__ */ new Map();
  return (key, said) => {
    const held = heldOf(said);
    if (held === void 0) {
      last.delete(key);
      return void 0;
    }
    if (last.get(key) === held.kind) return null;
    last.set(key, held.kind);
    return held;
  };
}
function heldOf(said) {
  const [, reason] = HELD.exec(said) ?? [];
  if (reason === void 0) return void 0;
  const decided = reason.replace(/^.*: limit \d+/, "");
  return { kind: REASONS.find(([, re]) => re.test(decided))?.[0] ?? "other", reason };
}
const stamp = (level, text) => `${(/* @__PURE__ */ new Date()).toISOString()} ${level} ${text}`;
function logger(threshold, write) {
  const track = holdTracker();
  return (level, text) => {
    if (level !== "debug") {
      const [, key = "", said = ""] = KEYED.exec(text) ?? [];
      if (track(key, said) === null && level === "info") level = "debug";
    }
    const line = stamp(level, text);
    if (writes(threshold, level)) write(line);
    return line;
  };
}
function holds(text) {
  const track = holdTracker();
  const found = [];
  for (const line of text.split("\n")) {
    const p = parsed(line);
    const held = p && track(p.key, p.said);
    if (held) found.push({ at: p.at, key: p.key, ...held });
  }
  return found;
}
function logLines(text, { since, level, n }) {
  const out = [];
  for (const line of text.split("\n")) {
    const p = parsed(line);
    if (!p || since !== null && Date.parse(p.at) < Date.parse(since) || !writes(level, p.level)) continue;
    const held = heldOf(p.said);
    out.push({ time: p.at, level: p.level, ref: REF.exec(p.key)?.[1] ?? null, text: p.text, ...held ? { reason: held.kind } : {} });
  }
  return out.slice(Math.max(0, out.length - n));
}
const PART = /^watcher\.log\.(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)$/;
const movedAt = (name) => (PART.exec(name)?.[1] ?? "").replace(/T(\d\d)-(\d\d)-(\d\d)-/, "T$1:$2:$3.");
const parts = (dir) => {
  try {
    return readdirSync(dir).filter((n) => PART.test(n)).sort();
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
};
function rotate(dir, max = 10 * 2 ** 20, now = /* @__PURE__ */ new Date()) {
  const file = join(dir, "watcher.log");
  if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) <= max) return;
  copyFileSync(file, join(dir, `watcher.log.${now.toISOString().replace(/[:.]/g, "-")}`));
  truncateSync(file);
}
function readLog(dir, since = null) {
  const all = parts(dir);
  const first = since === null ? 0 : Math.max(0, all.findIndex((n) => movedAt(n) >= since) - 1);
  const names = [...since !== null && all.every((n) => movedAt(n) < since) ? all.slice(-1) : all.slice(first), "watcher.log"];
  return names.map((n) => {
    try {
      return readFileSync(join(dir, n), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return "";
      throw e;
    }
  }).join("");
}
function dropParts(dir, cutoff) {
  const old = parts(dir).filter((n) => movedAt(n) < cutoff);
  for (const n of old) unlinkSync(join(dir, n));
  return old;
}
export {
  LEVELS,
  dropParts,
  holds,
  logLines,
  logger,
  parsed,
  readLog,
  rotate,
  stamp
};
