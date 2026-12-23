const METRICS = ["tokens", "outputTokens", "minutes"];
const CAPS = { tokens: true, outputTokens: false, minutes: true };
const WAIT_HOURS = 24;
const NAMES = { tokens: "tokens", outputTokens: "output tokens", minutes: "active minutes" };
const onOf = (caps) => METRICS.filter((m) => caps[m]);
const cacheRead = (model) => /(opus|sonnet)-5[-.][56](?!\d)/i.test(model) ? 0.05 : /(fable|mythos)-5[-.][12](?!\d)/i.test(model) ? 0.025 : 0.1;
function measure(rows) {
  return {
    tokens: Math.round(rows.reduce((s, r) => s + r.input_tokens + 1.25 * r.cache_creation_input_tokens + 5 * r.output_tokens + cacheRead(r.model) * r.cache_read_input_tokens, 0)),
    outputTokens: rows.reduce((s, r) => s + r.output_tokens, 0)
  };
}
const STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8];
function smooth(n) {
  let k = 1;
  while (k * 10 <= n) k *= 10;
  return Math.round((STEPS.find((s) => s * k >= n) ?? 10) * k);
}
const quantile = (sorted, q) => {
  const h = (sorted.length - 1) * q;
  const lo = Math.floor(h);
  return sorted[lo] + (h - lo) * (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]);
};
const LEFT_OUT = ["limit", "taken", "capped", "stalled", "timed out"];
const MAX_MINUTES = 120;
const START_MINUTES = 60;
const START_BUILD_MINUTES = 90;
const MIN_STALL = 30;
const START_STALL = 60;
const endsOf = (events, kind) => events.flatMap((e) => e.event === "ended" && e.kind === kind && !LEFT_OUT.includes(e.outcome) && !e.overridden && !e.waitedOut ? [e] : []);
const lastOf = (values) => values.filter((v) => typeof v === "number" && v > 0).slice(-50).sort((a, b) => a - b);
const timeOf = (values, start, min, max) => {
  const n = lastOf(values);
  return n.length < 10 ? start : Math.min(max, Math.max(min, smooth(1.5 * quantile(n, 0.99))));
};
const stallOf = (events, kind) => timeOf(endsOf(events, kind).map((e) => e.maxGap), START_STALL, MIN_STALL, Infinity);
function capsOf(events, kind, on) {
  const ends = endsOf(events, kind);
  const read = ends.flatMap((e) => Array.isArray(e.tokens) ? [measure(e.tokens)] : []);
  return Object.fromEntries(on.flatMap((m) => {
    if (m === "minutes") return kind === "schedule" ? [] : [[m, timeOf(ends.map((e) => e.active), kind === "build" ? START_BUILD_MINUTES : START_MINUTES, 0, MAX_MINUTES)]];
    const n = lastOf(read.map((r) => r[m]));
    return n.length < 10 ? [] : [[m, smooth(Math.max(1.5 * quantile(n, 0.99), 4 * quantile(n, 0.5)))]];
  }));
}
export {
  CAPS,
  METRICS,
  NAMES,
  WAIT_HOURS,
  capsOf,
  measure,
  onOf,
  smooth,
  stallOf
};
