import { readFileSync } from "node:fs";
import { join } from "node:path";
import { modelOnAgent } from "../core/config.mjs";
import { RISKS } from "../core/flow.mjs";
import { stateFolder } from "../core/state.mjs";
import { AGENTS, workerOf } from "../providers/agent/contract.mjs";
import { ENTRY } from "../watcher/queue.mjs";
const VARIANTS = ["full", "no-plugins", "no-rules", "no-review", "no-recheck"];
const FLOWS = ["builtin/build"];
const SCORERS = ["checks", "findings"];
const VERSION = /^(?:pull\/[1-9]\d{0,9}|[A-Za-z0-9][\w./-]{0,199})$/;
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v) => typeof v === "string" && v.trim() !== "";
const modelLabel = (m) => [m.agent, m.model, ...m.effort === void 0 ? [] : [m.effort]].join("/");
const labelOf = (c) => `${modelLabel(c)}/${c.variant}${c.review === void 0 ? "" : `+review:${modelLabel(c.review)}`}${c.flow === void 0 ? "" : `+flow:${c.flow}`}${c.version === void 0 ? "" : `@${c.version}`}`;
function flowRefusal(flow, variant, version) {
  if (flow === void 0) return void 0;
  if (typeof flow !== "string" || !FLOWS.includes(flow)) return `must be one of ${FLOWS.join(", ")}`;
  if (variant !== "full") return "a flow run takes the full variant alone: its template sets the review steps";
  return version === void 0 ? void 0 : "a flow run runs the installed plugin and takes no version";
}
function reviewerOf(v) {
  if (!isObject(v) || !AGENTS.includes(v["agent"]) || !text(v["model"]) || !(v["effort"] === void 0 || typeof v["effort"] === "string")) return void 0;
  try {
    workerOf({ agent: v["agent"], model: v["model"], effort: v["effort"] });
  } catch {
    return void 0;
  }
  const reviewer = { agent: v["agent"], model: v["model"], ...v["effort"] === void 0 ? {} : { effort: v["effort"] } };
  return modelOnAgent(reviewer.agent, reviewer, "review").length ? void 0 : reviewer;
}
const spent = (t) => t.input_tokens + t.output_tokens + t.cache_creation_input_tokens;
const T975 = [[1, 12.706], [2, 4.303], [3, 3.182], [4, 2.776], [5, 2.571], [6, 2.447], [7, 2.365], [8, 2.306], [9, 2.262], [10, 2.228], [11, 2.201], [12, 2.179], [13, 2.16], [14, 2.145], [15, 2.131], [16, 2.12], [17, 2.11], [18, 2.101], [19, 2.093], [20, 2.086], [21, 2.08], [22, 2.074], [23, 2.069], [24, 2.064], [25, 2.06], [26, 2.056], [27, 2.052], [28, 2.048], [29, 2.045], [30, 2.042], [40, 2.021], [60, 2], [120, 1.98]];
const t975 = (df) => T975.findLast(([at]) => at <= df)[1];
function estimate(xs) {
  const n = xs.length, mean = xs.reduce((a, b) => a + b, 0) / n, flat = xs.every((x) => Math.abs(x - xs[0]) < 1e-9);
  if (n < 2) return { mean, se: null, low: null, high: null, flat };
  const se = Math.sqrt(xs.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (n - 1) / n);
  return { mean, se, low: mean - t975(n - 1) * se, high: mean + t975(n - 1) * se, flat };
}
const SIGN_TASKS = 6;
function report(all, suite, since) {
  const taken = all.filter((r) => r.error === null && (suite === void 0 || r.suite === suite) && (since === void 0 || r.at >= since));
  const runs = taken.filter((r) => r.contaminated !== true);
  const byConfiguration = /* @__PURE__ */ new Map();
  const sums = /* @__PURE__ */ new Map();
  for (const r of runs) {
    const sum = sums.get(labelOf(r.configuration)) ?? { tokens: 0, wallMs: 0, findings: 0, reviewed: 0, rounds: 0, flowed: 0 };
    sums.set(labelOf(r.configuration), { tokens: sum.tokens + spent(r.tokens), wallMs: sum.wallMs + r.wallMs, findings: sum.findings + (r.findings ?? 0), reviewed: sum.reviewed + (typeof r.findings === "number" ? 1 : 0), rounds: sum.rounds + (r.rounds ?? 0), flowed: sum.flowed + (r.rounds === void 0 ? 0 : 1) });
    const tasks = byConfiguration.get(labelOf(r.configuration)) ?? /* @__PURE__ */ new Map();
    const task = JSON.stringify([(r.repo ?? ENTRY.exec(r.task)?.[1])?.toLowerCase() ?? null, r.suite, r.task]);
    const cell = tasks.get(task) ?? { solved: 0, k: 0 };
    tasks.set(task, { solved: cell.solved + (r.solved ? 1 : 0), k: cell.k + 1 });
    byConfiguration.set(labelOf(r.configuration), tasks);
  }
  const shares = new Map([...byConfiguration].map(([label, tasks]) => [label, new Map([...tasks].map(([task, c]) => [task, c.solved / c.k]))]));
  const rates = [...byConfiguration].map(([configuration, tasks]) => {
    const { mean, se, low, high } = estimate([...shares.get(configuration).values()]);
    const solved = [...tasks.values()].reduce((n, c) => n + c.solved, 0);
    const { tokens, wallMs, findings, reviewed, rounds, flowed } = sums.get(configuration);
    return { configuration, tasks: tasks.size, runs: [...tasks.values()].reduce((n, c) => n + c.k, 0), solved, rate: mean, se, low, high, tokensPerSolved: solved ? Math.round(tokens / solved) : null, minutesPerSolved: solved ? Math.round(wallMs / solved / 6e4) : null, findingsPerRun: reviewed ? findings / reviewed : null, roundsPerRun: flowed ? rounds / flowed : null };
  });
  const labels = [...shares.keys()];
  const differences = labels.flatMap((a, i) => labels.slice(i + 1).flatMap((b) => {
    const [sa, sb] = [shares.get(a), shares.get(b)];
    const both = [...sa.keys()].filter((t) => sb.has(t));
    if (!both.length) return [];
    const { mean, se, low, high, flat } = estimate(both.map((t) => sa.get(t) - sb.get(t)));
    const separable = low !== null && high !== null && (low > 0 || high < 0) && (!flat || both.length >= SIGN_TASKS);
    return [{ a, b, tasks: both.length, difference: mean, se, low, high, separable }];
  }));
  return { rates, differences, contaminated: taken.length - runs.length };
}
function reportByRisk(all, suite, since) {
  return [...RISKS, "unknown"].flatMap((risk) => {
    const mine = all.filter((r) => (r.risk ?? "unknown") === risk);
    return mine.length ? [{ risk, ...report(mine, suite, since) }] : [];
  });
}
function withinMargin(runs, c, first, margin) {
  const label = (x) => labelOf({ agent: x.agent, model: x.model, ...x.effort === void 0 ? {} : { effort: x.effort }, variant: "full" });
  const [a, b] = [label(c), label(first)];
  const d = report(runs).differences.find((d2) => d2.a === a && d2.b === b || d2.a === b && d2.b === a);
  if (d === void 0 || d.tasks < SIGN_TASKS || d.low === null || d.high === null) return false;
  const [low, mean] = d.a === a ? [d.low, d.difference] : [-d.high, -d.difference];
  return clears(low, mean, d.tasks, margin);
}
const clears = (low, mean, tasks, margin) => Math.min(low, mean - 3 / tasks) >= -margin;
const MARGIN = 0.05;
function benchLines(env) {
  let source;
  try {
    source = readFileSync(join(stateFolder(env), "bench.jsonl"), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  return source.split("\n").flatMap((line) => {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      return [];
    }
    if (!isObject(r)) return [];
    const c = r["configuration"];
    const worker = () => {
      try {
        return isObject(c) && !!workerOf({ agent: c["agent"], model: c["model"], effort: c["effort"] });
      } catch {
        return false;
      }
    };
    const configured = isObject(c) && typeof c["agent"] === "string" && typeof c["model"] === "string" && (c["effort"] === void 0 || typeof c["effort"] === "string") && worker() && VARIANTS.includes(c["variant"]) && (c["review"] === void 0 || reviewerOf(c["review"]) !== void 0) && (c["version"] === void 0 || typeof c["version"] === "string" && VERSION.test(c["version"])) && flowRefusal(c["flow"], c["variant"], c["version"]) === void 0;
    return typeof r["at"] === "string" && (r["repo"] === void 0 || r["repo"] === null || typeof r["repo"] === "string") && typeof r["suite"] === "string" && typeof r["task"] === "string" && configured && typeof r["solved"] === "boolean" && isObject(r["tokens"]) && ["input_tokens", "output_tokens", "cache_creation_input_tokens"].every((k) => typeof r["tokens"][k] === "number") && (r["findings"] === void 0 || r["findings"] === null || Number.isSafeInteger(r["findings"])) && (r["rounds"] === void 0 || Number.isSafeInteger(r["rounds"]) && r["rounds"] >= 0) ? [r] : [];
  });
}
export {
  MARGIN,
  SCORERS,
  SIGN_TASKS,
  VARIANTS,
  VERSION,
  benchLines,
  clears,
  flowRefusal,
  isObject,
  labelOf,
  modelLabel,
  report,
  reportByRisk,
  reviewerOf,
  spent,
  text,
  withinMargin
};
