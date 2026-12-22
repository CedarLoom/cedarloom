import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { hookSettings, resolveConfig } from "../core/config.mjs";
import { POINT_NAMES } from "../core/flow.mjs";
import { listRuns } from "../core/journal.mjs";
import { recordProposals } from "../watcher/proposals.mjs";
import { holds, readLog } from "../shared/log.mjs";
import { builder } from "../core/grade.mjs";
import { footprintThreshold } from "../watcher/footprint.mjs";
import { continued, firstTry, fold, medians, read, scope, score, since, tasksFile, total } from "../watcher/tasks.mjs";
import { help } from "../core/help.mjs";
import { sameRepo } from "../shared/repository.mjs";
const HOUR = 36e5;
const DAY = 24 * HOUR;
const round = (n, digits) => Math.round(n * 10 ** digits) / 10 ** digits;
const median = (n) => {
  if (!n.length) return 0;
  const s = n.toSorted((a, b) => a - b);
  return (s[s.length - 1 >> 1] + s[s.length >> 1]) / 2;
};
const hours = (from, to) => (Date.parse(to) - Date.parse(from)) / HOUR;
function pointRuns() {
  const { runs, unreadable } = listRuns();
  const points = runs.flatMap((run) => run.repo === null ? [] : run.verdicts.filter((v) => POINT_NAMES.includes(v.step)).map((v) => ({ repo: run.repo, point: v.step, step: v.reviewer.replace(/^\d+\. /, ""), at: v.recordedAt, held: v.verdict === "fail", ms: v.durationMs ?? 0 })));
  return { points, unreadable: unreadable.map((u) => u.runId) };
}
function flowPoints(points, from, until) {
  const out = /* @__PURE__ */ new Map();
  for (const p of points.filter((p2) => p2.at >= from && p2.at < until).sort((a, b) => a.point.localeCompare(b.point) || a.step.localeCompare(b.step))) {
    const steps = out.get(p.point) ?? out.set(p.point, /* @__PURE__ */ new Map()).get(p.point);
    const m = steps.get(p.step) ?? steps.set(p.step, { runs: 0, holds: 0, ms: 0 }).get(p.step);
    m.runs++;
    m.holds += p.held ? 1 : 0;
    m.ms += p.ms;
  }
  return Object.fromEntries([...out].map(([point, steps]) => [point, Object.fromEntries(steps)]));
}
const FENCED = "merge.before";
function fences(points, days, now, inScope) {
  const since2 = new Date(now - days * DAY).toISOString();
  const until = new Date(now).toISOString();
  const fenced = points.filter((p) => p.point === FENCED && p.at <= until);
  const heldSomewhere = new Set(fenced.filter((p) => p.held && p.at >= since2 && p.step.endsWith(" (user)")).map((p) => p.step));
  const steps = /* @__PURE__ */ new Map();
  for (const p of fenced.filter((p2) => inScope(p2.repo))) {
    const key = JSON.stringify([p.repo.toLowerCase(), p.step]);
    steps.set(key, [...steps.get(key) ?? [], p]);
  }
  const out = /* @__PURE__ */ new Map();
  for (const runs of steps.values()) {
    const recent = runs.filter((p) => p.at >= since2);
    if (!recent.length || recent.some((p) => p.held) || !runs.some((p) => p.at < since2) || heldSomewhere.has(runs[0].step)) continue;
    const { repo, point, step: full } = runs[0];
    const step = full.length > 120 ? `${full.slice(0, 117)}...` : full;
    const named = full.length > 400 ? `${full.slice(0, 383)} ${createHash("sha256").update(full).digest("hex").slice(0, 16)}` : full;
    const seconds = Math.round(recent.reduce((s, p) => s + p.ms, 0) / 1e3);
    const at = [...out.keys()].find((r) => sameRepo(r, repo)) ?? repo;
    out.set(at, [...out.get(at) ?? [], {
      key: `fence-prune ${point} ${named}`,
      title: `Remove the ${point} step ${step}: no hold in ${days} days`,
      why: `It ran ${recent.length} times in the last ${days} days and held none.`,
      impact: `Its removal saves ${seconds} s of run time per ${days} days.`,
      evidence: `${recent.length} runs, 0 holds and ${seconds} s since ${since2}, in this machine's run journals.`,
      removal: true,
      body: `The flow.points ${point} step ${step} ran ${recent.length} times on ${repo} since ${since2} without a hold, ${seconds} s in all. A check that never catches a failure adds run time and nothing else: remove it from the config that sets it, or dismiss this proposal to keep it.
`
    }]);
  }
  return out;
}
function measures(tasks, log, points, from, until, footprint) {
  const inWindow = (t) => t !== null && t >= from && t < until;
  const ended = tasks.filter((t) => t.outcome !== null && !continued(t.outcome) && inWindow(t.end));
  const merged = ended.filter((t) => t.outcome === "merged");
  const jobs = tasks.flatMap((t) => t.jobs).filter((j) => inWindow(j.end));
  const byAgent = {};
  for (const r of jobs.flatMap((j) => j.tokens ?? [])) byAgent[r.agent] = (byAgent[r.agent] ?? 0) + total([r]);
  const spent = Object.values(byAgent).reduce((s, n) => s + n, 0);
  const perMerge = (n) => merged.length ? Math.round(n / merged.length) : 0;
  const eachMerge = (count) => merged.length ? round(merged.reduce((s, t) => s + count(t), 0) / merged.length, 2) : 0;
  const firstTries = merged.filter(firstTry);
  const held = log.filter((h) => inWindow(h.at));
  const heldByReason = {};
  for (const h of held) heldByReason[h.kind] = (heldByReason[h.kind] ?? 0) + 1;
  const claim = (t) => t.phases.claimed?.start ?? t.start;
  const owned = merged.filter((t) => t.phases.owner.length);
  const reverted = merged.filter((t) => t.reverted !== null);
  const tally = (key) => {
    const counts = {};
    for (const t of reverted) counts[key(t)] = (counts[key(t)] ?? 0) + 1;
    return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  };
  const byBot = Map.groupBy(merged.flatMap((t) => t.bots), (b) => b.bot);
  const addressedRate = Object.fromEntries([...byBot].sort(([a], [b]) => a.localeCompare(b)).map(([bot, threads]) => {
    const addressed = threads.filter((b) => b.addressed).length;
    return [bot, { threads: threads.length, addressed, rate: round(addressed / threads.length, 3) }];
  }));
  const gated = jobs.flatMap((j) => j.roundGate ? [j.roundGate] : []);
  const gateThreads = gated.reduce((s, g) => s + g.wouldStart + g.wouldSkip, 0);
  const wouldSkip = gated.reduce((s, g) => s + g.wouldSkip, 0);
  return {
    tokensPerMerge: perMerge(spent),
    tokensPerMergeByAgent: Object.fromEntries(Object.entries(byAgent).sort(([a], [b]) => a.localeCompare(b)).map(([h, n]) => [h, perMerge(n)])),
    merges: merged.length,
    mergesPerDay: round(merged.length / (hours(from, until) / 24), 2),
    firstTryRate: ended.length ? round(firstTries.length / ended.length, 3) : 0,
    ownerStops: jobs.filter((j) => j.outcome === "stopped").length,
    heldStarts: held.length,
    heldByReason,
    medianHours: {
      claimToPr: round(median(merged.map((t) => hours(claim(t), t.phases.push.end))), 2),
      prToOwner: round(median(owned.map((t) => hours(t.phases.push.end, t.phases.owner[0].start))), 2),
      ownerToMerge: round(median(owned.map((t) => hours(t.phases.owner[0].start, t.end))), 2),
      claimToMerge: round(median(merged.map((t) => hours(claim(t), t.end))), 2)
    },
    ownerTouchesPerMerge: eachMerge((t) => t.phases.owner.length + t.counts.questions),
    conflictsPerMerge: eachMerge((t) => t.counts.conflicts),
    ciRunsPerMerge: eachMerge((t) => t.counts.ciRed + t.counts.ciGreen),
    reverts: reverted.length,
    revertRate: merged.length ? round(reverted.length / merged.length, 3) : 0,
    fixedAfterRate: merged.length ? round(merged.filter((t) => t.fixedAfter !== null).length / merged.length, 3) : 0,
    revertsByAgent: tally((t) => builder(t)?.agent ?? "unknown"),
    revertsByModel: tally((t) => builder(t)?.model ?? "unknown"),
    addressedRate,
    roundGate: { threads: gateThreads, wouldSkip, wouldSkipShare: gateThreads ? round(wouldSkip / gateThreads, 3) : 0 },
    runs: { tasks: ended.length, jobs: jobs.length, tokensUnread: jobs.filter((j) => !j.tokens).length, withOwner: owned.length },
    flowPoints: flowPoints(points, from, until),
    footprintThreshold: footprint,
    window: { since: from, until }
  };
}
function periods(from, until, by) {
  const a = Date.parse(from);
  const b = Date.parse(until);
  const day = Math.floor(a / DAY) * DAY;
  const step = by === "day" ? DAY : 7 * DAY;
  const out = [];
  for (let t = by === "day" ? day : day - (new Date(day).getUTCDay() + 6) % 7 * DAY; t < b; t += step) {
    out.push([new Date(Math.max(t, a)).toISOString(), new Date(Math.min(t + step, b)).toISOString()]);
  }
  return out;
}
function rubric() {
  let text = "";
  try {
    text = readFileSync(join(dirname(dirname(tasksFile())), "scores.jsonl"), "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const found = /* @__PURE__ */ new Map();
  for (const line of text.split("\n")) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!row || typeof row.repo !== "string" || typeof row.job !== "string" || typeof row.scorer !== "string" || typeof row.score !== "number") continue;
    const k = `${row.repo.toLowerCase()} ${row.job}`;
    found.set(k, { ...found.get(k), [row.scorer]: row.score });
  }
  return found;
}
function rows(tasks, all, from, until) {
  const kinds = medians(all);
  const { scores } = hookSettings().features;
  const graded = rubric();
  return tasks.flatMap((t) => {
    const taskScore = score(t, kinds, scores);
    return t.jobs.filter((j) => j.end >= from && j.end < until).map((j) => ({
      repo: t.repo,
      issue: t.issue,
      pr: t.pr,
      job: j.job,
      kind: j.kind,
      agent: j.agent,
      start: j.start,
      end: j.end,
      outcome: j.outcome,
      reason: j.reason,
      tokens: total(j.tokens) ?? null,
      calls: j.calls,
      taskOutcome: t.outcome,
      taskScore,
      scores: graded.get(`${t.repo.toLowerCase()} ${j.job}`) ?? {}
    }));
  }).sort((a, b) => a.end.localeCompare(b.end));
}
function main(args) {
  const { values } = parseArgs({ args, options: { since: { type: "string" }, until: { type: "string" }, by: { type: "string" }, rows: { type: "boolean" }, propose: { type: "boolean" }, repo: { type: "string", multiple: true }, owner: { type: "string", multiple: true } } });
  if (values.propose) {
    if (values.since !== void 0 || values.until !== void 0 || values.by !== void 0 || values.rows) throw new Error("--propose takes only --repo and --owner: its window is kaizen.unusedFenceDays");
    const days = resolveConfig({ project: null, skipProject: true }).kaizen.unusedFenceDays;
    const { points, unreadable } = pointRuns();
    if (unreadable.length) throw new Error(`run journals not readable, so no proposal is recorded: ${unreadable.join(", ")}`);
    const inScope2 = scope(values.repo ?? [], values.owner ?? []);
    const proposed = [...fences(points, days, Date.now(), inScope2)].map(([repo, items]) => ({ repo, ...recordProposals({ origin: "kaizen", repo, items }) }));
    console.log(JSON.stringify({ added: proposed.flatMap((p) => p.added.map((a) => ({ repo: p.repo, ...a }))), skipped: proposed.flatMap((p) => p.skipped.map((s) => ({ repo: p.repo, ...s }))) }, null, 2));
    return;
  }
  const from = since(values.since ?? "7d");
  const until = values.until === void 0 ? (/* @__PURE__ */ new Date()).toISOString() : since(values.until);
  if (from >= until) throw new Error(`--since ${from} is not before --until ${until}`);
  const by = values.by;
  if (by !== void 0 && by !== "day" && by !== "week") throw new Error(`--by takes day or week, not ${by}`);
  if (by && values.rows) throw new Error("--by and --rows do not go together");
  const inScope = scope(values.repo ?? [], values.owner ?? []);
  const file = tasksFile();
  const events = read(file);
  const all = fold(events);
  const tasks = all.filter((t) => inScope(t.repo));
  let out;
  if (values.rows) out = rows(tasks, all, from, until);
  else {
    const log = readLog(dirname(file), from);
    const held = holds(log).filter((h) => inScope(/(?:^|\s)([^\s#]+\/[^\s#]+)/.exec(h.key)?.[1] ?? ""));
    const read2 = pointRuns();
    if (read2.unreadable.length) console.error(`kaizen: run journals not readable, left out of flowPoints: ${read2.unreadable.join(", ")}`);
    const points = read2.points.filter((p) => inScope(p.repo));
    const footprint = footprintThreshold(events);
    out = by ? periods(from, until, by).map(([a, b]) => measures(tasks, held, points, a, b, footprint)) : measures(tasks, held, points, from, until, footprint);
  }
  console.log(JSON.stringify(out, null, 2));
}
if (!help(import.meta.url, process.argv.slice(2))) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`kaizen: ${e.message}`);
    process.exitCode = 1;
  }
}
