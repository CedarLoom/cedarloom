import { METRICS } from "../shared/metrics.mjs";
const VALUE = /^([1-9]\d{0,11}|x2|unlimited)$/;
const isCap = (v) => {
  if (v === null || typeof v !== "object") return false;
  const c = v;
  const keys = Object.keys(c).filter((k) => k !== "at");
  const metrics = keys.length > 0 && keys.every((k) => METRICS.includes(k) && Number.isSafeInteger(c[k]) && c[k] > 0);
  return typeof c["at"] === "string" && !Number.isNaN(Date.parse(c["at"])) && (metrics || keys.length === 1 && c["unlimited"] === true);
};
function parse(text) {
  const doc = JSON.parse(text);
  if (doc === null || typeof doc !== "object" || Array.isArray(doc) || !Object.values(doc).every(isCap)) throw new Error("not the usage caps by owner/repo#n");
  return doc;
}
function keysOf(job, jobs) {
  const repo = job.repo.toLowerCase();
  const issue = (j) => j.issue === void 0 ? [] : [`${(j.tracker ?? j.repo).toLowerCase()}#${j.issue}`];
  const others = job.pr === void 0 ? [] : jobs.filter((j) => j.repo.toLowerCase() === repo && j.pr === job.pr).flatMap(issue);
  return [.../* @__PURE__ */ new Set([...issue(job), ...job.pr === void 0 ? [] : [`${repo}#${job.pr}`], ...others])];
}
const capOf = (caps, job, jobs) => keysOf(job, jobs).flatMap((k) => Object.hasOwn(caps, k) ? [caps[k]] : []).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1) ?? null;
function applied(cap, own, on) {
  if (cap?.unlimited) return {};
  return Object.fromEntries(on.flatMap((m) => {
    const n = cap?.[m] ?? own[m];
    return n === void 0 ? [] : [[m, n]];
  }));
}
const overrides = (cap, on) => cap !== null && (cap.unlimited === true || on.some((m) => cap[m] !== void 0));
function next(value, now, at, owner = null) {
  if (value === "unlimited") return { at, unlimited: true };
  if (value !== "x2") return { ...owner?.unlimited ? {} : owner, at, tokens: Number(value) };
  const set = Object.entries(now);
  if (!set.length) throw new Error("x2: the task has no cap to double; give tokens or unlimited");
  return { at, ...Object.fromEntries(set.map(([m, n]) => [m, n * 2])) };
}
export {
  VALUE,
  applied,
  capOf,
  keysOf,
  next,
  overrides,
  parse
};
