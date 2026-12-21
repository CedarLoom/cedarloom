import { counted } from "../shared/account-usage.mjs";
import { AGENTS } from "../providers/agent/contract.mjs";
const BENCH_RUN_HOURS = 1.5;
const JUDGE_HOURS = 1;
const DAY = 864e5;
const texts = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
const time = (v) => Number.isSafeInteger(v) && v > 0 ? v : void 0;
const entriesOf = (v) => typeof v === "object" && v !== null ? Object.entries(v).flatMap(([k, at]) => time(at) ? [[k, at]] : []) : [];
function keptOf(doc) {
  const used = typeof doc["used"] === "object" && doc["used"] !== null ? doc["used"] : {};
  return { seen: texts(doc["seen"]) ? doc["seen"] : null, pending: texts(doc["pending"]) ? doc["pending"] : [], used: { bench: Object.fromEntries(entriesOf(used["bench"])), judge: Object.fromEntries(entriesOf(used["judge"])) }, suites: Object.fromEntries(Object.entries(typeof doc["suites"] === "object" && doc["suites"] !== null ? doc["suites"] : {}).flatMap(([a, s]) => AGENTS.includes(a) ? [[a, Object.fromEntries(entriesOf(s))]] : [])) };
}
function claudeModels(doc) {
  const grades = doc?.grades?.claude ?? {};
  return [...new Set(Object.values(grades).flatMap((g) => typeof g?.model === "string" ? [g.model] : []))];
}
function withModels(kept, models, bench) {
  const added = kept.seen === null || !bench ? [] : models.filter((m) => !kept.seen?.includes(m));
  return { ...kept, seen: models, pending: [...kept.pending.filter((m) => models.includes(m)), ...added.filter((m) => !kept.pending.includes(m))] };
}
function leftover(usage, agent, rate, workers, lines, now) {
  const reading = usage.state === "on" ? usage.agents.find((h) => h.agent === agent) : void 0;
  const a = reading?.state === "read" ? counted(reading.accounts).find((x) => x.active) : void 0;
  const seven = a?.seven;
  if (!a || !seven || seven.resetsAt === null || seven.resetsAt <= now || rate.b7 === null) return null;
  const hours = (seven.resetsAt - now) / 36e5;
  return { points: Math.max(0, (a.lines ?? lines).weekly - seven.pct) - workers * rate.b7 * hours, hours, resetsAt: seven.resetsAt, b7: rate.b7 };
}
function nextRun(kept, bench, judges) {
  const fits = (left, hours, used, burnHours = hours) => left !== null && hours <= left.hours && burnHours * left.b7 <= left.points && !(used !== void 0 && Math.abs(left.resetsAt - used) < DAY);
  const roomOf = (a) => bench?.room?.[a] ?? bench?.agents.find((x) => x.agent === a)?.left ?? null;
  for (const { agent, left } of bench?.agents ?? []) {
    const last = (name) => kept.suites[agent]?.[name] ?? 0;
    const hours = (s2) => (s2.runs[agent] ?? 0) * BENCH_RUN_HOURS;
    const extras = (s2) => (s2.extra?.[agent] ?? []).filter((a) => a !== agent);
    const s = bench?.suites.toSorted((a, b) => last(a.name) - last(b.name)).find((x) => {
      const h = hours(x);
      return h > 0 && fits(left, h, kept.used.bench[agent]) && extras(x).every((a) => fits(roomOf(a), h, void 0, JUDGE_HOURS));
    });
    if (s && left) {
      const until = Math.min(left.resetsAt, ...extras(s).flatMap((a) => {
        const r = roomOf(a);
        return r ? [r.resetsAt] : [];
      }));
      return { kind: "bench", suite: s.name, agent, model: agent === "claude" ? kept.pending[0] ?? null : null, hours: hours(s), until };
    }
  }
  const judge = judges.find((j) => fits(j.left, JUDGE_HOURS, kept.used.judge[j.agent]));
  return judge?.left ? { kind: "judge", agent: judge.agent, hours: JUDGE_HOURS, until: judge.left.resetsAt } : null;
}
function begun(kept, next, resetsAt, now) {
  return next.kind === "bench" ? { ...kept, used: { ...kept.used, bench: { ...kept.used.bench, [next.agent]: resetsAt } }, suites: { ...kept.suites, [next.agent]: { ...kept.suites[next.agent], [next.suite]: now } } } : { ...kept, used: { ...kept.used, judge: { ...kept.used.judge, [next.agent]: resetsAt } } };
}
export {
  begun,
  claudeModels,
  keptOf,
  leftover,
  nextRun,
  withModels
};
