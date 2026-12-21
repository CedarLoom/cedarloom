import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { hookSettings, LOGIN } from "../core/config.mjs";
import { QUESTION } from "../core/question.mjs";
import { REPO_NAME } from "../core/registry.mjs";
import { stateFolder } from "../core/state.mjs";
import { isLockfile } from "../core/verdict.mjs";
import { NOT_PASSED } from "./watch.mjs";
const continued = (outcome) => outcome === "limit" || outcome === "taken";
const KINDS = ["build", "follow-up", "conflict", "review", "fix"];
const iso = (t) => new Date(t).toISOString();
const first = (times) => times.filter((t) => typeof t === "string").sort()[0] ?? null;
function modelMismatch(pinned, tokens) {
  if (pinned === void 0 || tokens === "unreadable") return false;
  const pin = pinned.replace(/\[[^\]]*\]$/, "").toLowerCase();
  return tokens.some((r) => !r.subagent && !r.reviewer && r.agent !== "antigravity" && !r.model.toLowerCase().includes(pin));
}
function tokensOf(rows2) {
  const sums = /* @__PURE__ */ new Map();
  for (const r of rows2) {
    const k = `${r.agent}\0${r.model}\0${r.account}\0${r.subagent}\0${r.subagent_type}\0${r.reviewer}`;
    const sum = sums.get(k) ?? { agent: r.agent, model: r.model, account: r.account, subagent: r.subagent, ...r.subagent_type === void 0 ? {} : { subagent_type: r.subagent_type }, reviewer: r.reviewer, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    for (const n of ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]) sum[n] += r[n];
    sums.set(k, sum);
  }
  return [...sums.values()];
}
function findings(body) {
  const count = (label) => body.match(new RegExp(`^\\s*\\d+\\. \\*\\*${label}:`, "gm"))?.length ?? 0;
  return { blocking: count("Blocking"), important: count("Important"), minor: count("Minor") };
}
function closing(c) {
  const heads = Map.groupBy(c.runs, (r) => r.headSha);
  const ci = [...heads.values()].filter((rs) => rs.every((r) => r.status === "completed")).map((rs) => ({
    start: iso(first(rs.map((r) => r.createdAt)) ?? ""),
    end: iso(rs.map((r) => r.updatedAt).sort().at(-1) ?? ""),
    result: rs.some((r) => NOT_PASSED.includes(r.conclusion ?? "")) ? "red" : "green"
  })).sort((a, b) => a.start.localeCompare(b.start));
  const opened = iso(c.opened);
  const reviews = c.texts.filter((t) => !Number.isNaN(Date.parse(t.at))).filter((t) => t.kind === "review" && (t.body.trim() || ["APPROVED", "CHANGES_REQUESTED"].includes(t.state ?? "")) || t.kind === "comment" && Object.values(findings(t.body)).some(Boolean)).map((t) => ({ start: ci.findLast((r) => r.start <= iso(t.at))?.start ?? opened, end: iso(t.at), findings: findings(t.body) })).sort((a, b) => a.end.localeCompare(b.end));
  const owner = [];
  for (const e of c.labels.filter((e2) => e2.label.toLowerCase() === c.needsHuman.toLowerCase()).sort((a, b) => a.at.localeCompare(b.at))) {
    const open = owner.at(-1)?.end === null ? owner.at(-1) : void 0;
    if (e.event === "labeled" && !open) owner.push({ start: iso(e.at), end: null });
    else if (e.event === "unlabeled" && open) open.end = iso(e.at);
  }
  const at = iso(c.at);
  for (const span of owner) span.end ??= at;
  return { event: "closed", at, repo: c.repo, issue: c.issue, pr: c.pr, state: c.state, pushed: first([...ci.map((r) => r.start), opened]) ?? opened, opened, ci, reviews, questions: c.texts.filter((t) => t.kind === "comment" && t.body.startsWith(QUESTION)).length, owner, mergeCommit: c.mergeCommit, ...c.bots ? { bots: c.bots } : {} };
}
const ADDRESS_LINES = 3;
function changedLines(patch, side) {
  const [own, other] = side === "old" ? ["-", "+"] : ["+", "-"];
  const out = [];
  let line = 0;
  for (const l of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (hunk) line = Number(hunk[side === "old" ? 1 : 2]);
    else if (l.startsWith(own)) out.push(line++);
    else if (l.startsWith(other)) out.push(line);
    else if (!l.startsWith("\\")) line++;
  }
  return out;
}
function botThreads(comments, head, compared) {
  const opening = [...Map.groupBy(comments, (c) => c.thread).values()].map((cs) => cs.toSorted((a, b) => a.at.localeCompare(b.at))[0]);
  return opening.flatMap((c) => {
    if (!c.bot || c.author === null || c.path === null || c.line === null || c.commit === null) return [];
    if (c.commit === head) return [{ bot: c.author, addressed: false }];
    const files = compared(c.commit);
    if (files === null) return [];
    const file = files.find((f) => f.path === c.path || f.previousPath === c.path);
    if (file && file.patch === null) return [];
    return [{ bot: c.author, addressed: file !== void 0 && changedLines(file.patch, "old").some((l) => Math.abs(l - c.line) <= ADDRESS_LINES) }];
  });
}
function roundGate(threads, pushed) {
  return threads.map((thread) => {
    const file = pushed?.find((f) => f.path === thread.path);
    const start = pushed === null || thread.line === null || thread.left === true || file !== void 0 && (file.patch === null || changedLines(file.patch, "new").some((l) => Math.abs(l - thread.line) <= ADDRESS_LINES));
    return { thread, start };
  });
}
const REVERT_DAYS = 14;
const DAY = 864e5;
function reverts(merged, commits) {
  const oldest = commits.toSorted((a, b) => a.at.localeCompare(b.at));
  return merged.flatMap(({ closed, subject }) => {
    const by = oldest.find((c) => c.oid !== closed.mergeCommit && Date.parse(c.at) >= Date.parse(closed.at) && (`${c.subject}
${c.body}`.includes(`This reverts commit ${closed.mergeCommit}`) || subject !== "" && c.subject.replace(/ \(#\d+\)$/, "") === `Revert "${subject}"`));
    return by ? [{ event: "reverted", at: iso(by.at), repo: closed.repo, issue: closed.issue, pr: closed.pr, merge: closed.mergeCommit, commit: by.oid }] : [];
  });
}
const FIX_DAYS = 14;
function fixesAfter(merged, commits) {
  return merged.flatMap((closed) => {
    const index = commits.findIndex((c) => c.oid === closed.mergeCommit);
    if (index < 0) return [];
    const files = new Set(commits[index].files.filter((f) => !isLockfile(f)));
    const at = Date.parse(closed.at);
    const by = commits.slice(0, index).findLast((c) => Date.parse(c.at) - at <= FIX_DAYS * DAY && c.files.some((f) => files.has(f)));
    return by ? [{ event: "fixed-after", at: iso(by.at), repo: closed.repo, issue: closed.issue, pr: closed.pr, merge: closed.mergeCommit, commit: by.oid }] : [];
  });
}
function grouped(sorted) {
  const issueOf = /* @__PURE__ */ new Map();
  for (const e of sorted) if (e.issue !== null && e.pr !== null) issueOf.set(`${e.repo.toLowerCase()}#${e.pr}`, e.issue);
  const run = (e) => e.event === "ended" ? `${e.repo.toLowerCase()} ${e.first ?? e.job}` : "";
  const named = /* @__PURE__ */ new Map();
  for (const e of sorted) if (run(e) && (e.issue !== null || e.pr !== null) && !named.has(run(e))) named.set(run(e), e);
  const groups = /* @__PURE__ */ new Map();
  for (const e of sorted) {
    const repo = e.repo.toLowerCase();
    const at = e.issue === null && e.pr === null ? named.get(run(e)) ?? e : e;
    const issue = at.issue ?? (at.pr === null ? void 0 : issueOf.get(`${repo}#${at.pr}`));
    const k = issue !== void 0 ? `${repo} issue ${issue}` : at.pr !== null ? `${repo} pr ${at.pr}` : `${repo} job ${"job" in e ? e.first ?? e.job : e.at}`;
    groups.set(k, [...groups.get(k) ?? [], e]);
  }
  return [...groups.values()];
}
function fold(events) {
  const sorted = events.filter((e) => e.event !== "ended" || KINDS.includes(e.kind)).toSorted((a, b) => a.at.localeCompare(b.at));
  return grouped(sorted).map((es) => {
    const ended = [...new Map(es.flatMap((e) => e.event === "ended" ? [[e.job, e]] : [])).values()];
    const jobs = ended.map((e) => ({ job: e.job, kind: e.kind, start: iso(e.start), end: e.exitAt ?? e.at, outcome: e.outcome, sessionProvider: e.sessionProvider, agent: e.agent, model: e.model, effort: e.effort, version: e.version ?? null, tokens: Array.isArray(e.tokens) ? e.tokens : null, calls: e.calls === "unreadable" ? null : e.calls, reason: e.reason ?? null, waits: e.waits ?? null, ownerWaits: e.ownerWaits ?? [], roundGate: e.roundGate ?? null }));
    const closed = es.findLast((e) => e.event === "closed");
    const queuedAt = es.find((e) => e.event === "queued")?.at;
    const claimedAt = es.find((e) => e.event === "claimed")?.at;
    const builds = jobs.filter((j) => j.kind === "build" || j.kind === "fix");
    const build = builds.length ? { start: builds[0].start, end: builds.map((j) => j.end).sort().at(-1) } : null;
    const claim = es.findLast((e) => e.event === "claimed")?.at;
    const after = jobs.filter((j) => (!closed || j.start > closed.at) && (!claim || j.start >= claim));
    const retried = closed !== void 0 && (after.length > 0 || es.some((e) => e.event === "claimed" && e.at > closed.at));
    const outcome = closed && !retried ? closed.state : after.at(-1)?.outcome ?? null;
    const ci = closed?.ci ?? [];
    const fix = jobs.flatMap((j) => j.kind === "follow-up" || j.kind === "conflict" ? [{ start: j.start, end: j.end, kind: j.kind }] : []);
    const review = closed?.reviews ?? [];
    const last = es.at(-1);
    const merge = outcome === "merged" ? closed?.mergeCommit : void 0;
    const within2 = (event, days) => typeof merge === "string" ? es.find((e) => e.event === event && e.merge === merge && Date.parse(e.at) - Date.parse(closed.at) <= days * DAY)?.at ?? null : null;
    const reverted = within2("reverted", REVERT_DAYS);
    return {
      repo: last.repo,
      issue: es.find((e) => e.issue !== null)?.issue ?? null,
      pr: es.findLast((e) => e.pr !== null)?.pr ?? null,
      outcome,
      start: first([...es.map((e) => e.at), ...jobs.map((j) => j.start), closed?.pushed]),
      end: outcome === null ? null : closed && !retried ? closed.at : after.map((j) => j.end).sort().at(-1) ?? null,
      reverted,
      fixedAfter: within2("fixed-after", FIX_DAYS),
      // Each merged pull request's, the last closed event that recorded bots: a reopened issue's task can hold several, and an unread retry keeps the earlier sample.
      bots: [...new Map(es.flatMap((e) => e.event === "closed" && e.state === "merged" && e.bots !== void 0 ? [[e.pr, e.bots]] : [])).values()].flat(),
      phases: {
        queued: queuedAt ? { start: queuedAt, end: first([claimedAt, build?.start]) } : null,
        claimed: claimedAt ? { start: claimedAt, end: closed?.pushed ?? build?.end ?? null } : null,
        build,
        push: closed ? { start: closed.pushed, end: closed.opened } : null,
        ci,
        review,
        fix,
        owner: closed?.owner ?? [],
        merge: closed?.state === "merged" ? { start: ci.findLast((r) => r.result === "green")?.end ?? closed.opened, end: closed.at } : null
      },
      counts: {
        ciRed: ci.filter((r) => r.result === "red").length,
        ciGreen: ci.filter((r) => r.result === "green").length,
        findings: review.reduce((s, r) => ({ blocking: s.blocking + r.findings.blocking, important: s.important + r.findings.important, minor: s.minor + r.findings.minor }), { blocking: 0, important: 0, minor: 0 }),
        followUps: jobs.filter((j) => j.kind === "follow-up" && !continued(j.outcome)).length,
        conflicts: jobs.filter((j) => j.kind === "conflict" && !continued(j.outcome)).length,
        questions: closed?.questions ?? 0
      },
      jobs
    };
  });
}
function rows(file) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return text.split("\n").flatMap((line) => {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      return [];
    }
    return e && typeof e === "object" ? [e] : [];
  });
}
const read = (file) => rows(file).filter((e) => typeof e.at === "string" && !Number.isNaN(Date.parse(e.at)) && typeof e.repo === "string" && ["queued", "claimed", "ended", "closed", "reverted", "fixed-after"].includes(String(e.event)));
function tasksFile() {
  return join(stateFolder(), "watcher", "tasks.jsonl");
}
function scope(repos, owners) {
  for (const r of repos) if (!REPO_NAME.test(r)) throw new Error(`--repo takes owner/repo, not ${r}`);
  for (const o of owners) if (!LOGIN.test(o)) throw new Error(`--owner takes a GitHub user or organization, not ${o}`);
  if (!repos.length && !owners.length) return () => true;
  const named = new Set(repos.map((r) => r.toLowerCase()));
  const of = new Set(owners.map((o) => o.toLowerCase()));
  return (repo) => repo !== null && REPO_NAME.test(repo) && (named.has(repo.toLowerCase()) || of.has((repo.split("/")[0] ?? "").toLowerCase()));
}
function since(value) {
  const span = /^([1-9]\d{0,5})([mhd])$/.exec(value);
  const date = /^(\d{4})-(\d\d)-(\d\d)/.exec(value);
  const real = date !== null && Number(date[3]) <= new Date(Date.UTC(Number(date[1]), Number(date[2]), 0)).getUTCDate();
  const at = span ? Date.now() - Number(span[1]) * { m: 6e4, h: 36e5, d: 864e5 }[span[2]] : real ? Date.parse(value) : NaN;
  if (Number.isNaN(at)) throw new Error(`--since takes <n>m, <n>h, <n>d or a date such as 2026-12-01, not ${value}`);
  return new Date(at).toISOString();
}
const total = (t) => t?.reduce((s, r) => s + r.input_tokens + r.output_tokens + r.cache_creation_input_tokens, 0);
const tokensKnown = (t) => t.jobs.length > 0 && t.jobs.every((j) => j.tokens);
const spentBy = (t) => tokensKnown(t) ? t.jobs.reduce((s, j) => s + total(j.tokens), 0) : null;
function tokenParts(t) {
  if (!tokensKnown(t)) return null;
  const rows2 = t.jobs.flatMap((j) => j.tokens);
  return { main: total(rows2.filter((r) => !r.subagent)), subagents: total(rows2.filter((r) => r.subagent)), cacheReads: rows2.reduce((s, r) => s + r.cache_read_input_tokens, 0) };
}
const clamp = (x) => Math.min(1, Math.max(0, x));
const rounds = (t) => t.counts.followUps + t.counts.conflicts;
const firstTry = (t) => t.outcome === "merged" && t.reverted === null && rounds(t) === 0 && t.jobs.filter((j) => (j.kind === "build" || j.kind === "fix") && !continued(j.outcome)).length === 1;
const HOUR = 36e5;
const hoursToMerge = (t) => t.outcome === "merged" && t.end ? (Date.parse(t.end) - Date.parse(t.start)) / HOUR : null;
function within(waits2, start, end) {
  let sum = 0;
  let reach = start;
  for (const [a, b] of waits2.map((w) => [Date.parse(w.from), w.to === void 0 ? end : Date.parse(w.to)]).toSorted((x, y) => x[0] - y[0])) {
    const from = Math.max(a, reach);
    const to = Math.min(b, end);
    if (to > from) {
      sum += to - from;
      reach = to;
    }
  }
  return sum;
}
const asWaits = (spans) => spans.flatMap((s) => s === null ? [] : [{ from: s.start, ...s.end === null ? {} : { to: s.end } }]);
const ownerWaits = (t) => [...asWaits(t.phases.owner), ...t.jobs.flatMap((j) => j.ownerWaits)];
function waits(t, now) {
  const end = Date.parse(t.end ?? now);
  const hours = (ms) => Math.round(ms / HOUR * 100) / 100;
  const of = (ws) => within(ws, Date.parse(t.start), end);
  return { queue: hours(of(asWaits([t.phases.queued]))), owner: hours(of(ownerWaits(t))), ci: hours(of(asWaits(t.phases.ci))), limit: hours(t.jobs.reduce((s, j) => s + (j.waits?.limit ?? 0) * 6e4, 0)) };
}
function workHours(t) {
  if (t.outcome !== "merged" || !t.end) return null;
  const from = Date.parse(t.phases.claimed?.start ?? first(t.jobs.map((j) => j.start)) ?? t.start);
  const to = Date.parse(t.end);
  return Math.max(0, to - from - within([...ownerWaits(t), ...asWaits(t.phases.ci)], from, to)) / HOUR;
}
const whole = (j) => !continued(j.outcome);
const median = (n) => {
  const s = n.toSorted((a, b) => a - b);
  return (s[s.length - 1 >> 1] + s[s.length >> 1]) / 2;
};
function medians(tasks) {
  const byKind = Map.groupBy(tasks.flatMap((t) => t.jobs).filter((j) => j.tokens && whole(j)), (j) => j.kind);
  return new Map([...byKind].map(([kind, jobs]) => [kind, median(jobs.map((j) => total(j.tokens)))]));
}
const round2 = (n) => Math.round(n * 100) / 100;
function rawScoreParts(t, kinds, scores) {
  const hours = workHours(t);
  const tokens = spentBy(t);
  const usual = t.jobs.filter(whole).reduce((s, j) => s + (kinds.get(j.kind) ?? NaN), 0);
  const hasCalls = scores && t.jobs.length > 0 && t.jobs.every((j) => j.calls);
  const failed = hasCalls ? t.jobs.reduce((s, j) => s + j.calls.failed, 0) : null;
  const repeated = hasCalls ? t.jobs.reduce((s, j) => s + j.calls.repeated, 0) : null;
  const calls = failed !== null && repeated !== null ? failed + repeated : null;
  const firstCi = t.phases.ci[0]?.result ?? null;
  const firstCiRatio = t.phases.ci.length ? Number(firstCi === "green") : null;
  const nRounds = rounds(t);
  const touches = t.phases.owner.length + t.counts.questions;
  const timeRatio = hours === null ? 0 : clamp((25 - hours) / 24);
  const tokensRatio = tokens === null || !(usual + tokens) ? null : usual / (usual + tokens);
  const callsRatio = calls === null ? null : clamp(1 - calls / 10);
  const median2 = Number.isFinite(usual) ? Math.round(usual) : null;
  return [
    { name: "merged", weight: 40, ratio: t.outcome === "merged" ? 1 : 0, values: { outcome: t.outcome }, reason: t.outcome === "merged" ? null : `outcome was ${t.outcome}` },
    { name: "firstCi", weight: 10, ratio: firstCiRatio, values: { result: firstCi, rounds: t.phases.ci.length }, reason: firstCiRatio === null ? "no CI rounds" : firstCiRatio === 1 ? null : `first CI round was ${firstCi}` },
    { name: "rounds", weight: 10, ratio: clamp(1 - nRounds / 3), values: { rounds: nRounds, followUps: t.counts.followUps, conflicts: t.counts.conflicts }, reason: nRounds === 0 ? null : `${nRounds} follow-up or conflict ${nRounds === 1 ? "round" : "rounds"}` },
    { name: "ownerTouches", weight: 10, ratio: clamp(1 - touches / 2), values: { touches, ownerPhases: t.phases.owner.length, questions: t.counts.questions }, reason: touches === 0 ? null : `${touches} owner ${touches === 1 ? "touch" : "touches"}` },
    { name: "time", weight: 10, ratio: timeRatio, values: { hours: hours === null ? null : round2(hours) }, reason: hours === null ? "task did not merge" : timeRatio >= 1 ? null : `${Math.round(hours * 10) / 10} active hours to merge` },
    { name: "tokens", weight: 10, ratio: tokensRatio, values: { tokens, median: median2 }, reason: tokensRatio === null ? "worker tokens unread or no kind median" : tokensRatio >= 1 ? null : `${tokens} tokens vs ${median2} kind median` },
    { name: "efficiency", weight: 10, ratio: callsRatio, values: { failed, repeated }, reason: callsRatio === null ? scores ? "worker tool calls unread" : "features.scores is off" : calls === 0 ? null : `${failed} failed and ${repeated} repeated tool calls` }
  ];
}
function scoreParts(t, kinds, scores) {
  if (t.outcome === null) return null;
  const parts = rawScoreParts(t, kinds, scores);
  const activeWeight = parts.reduce((s, p) => s + (p.ratio === null ? 0 : p.weight), 0);
  return parts.map(({ name, weight, ratio, values, reason }) => ({
    name,
    weight,
    points: ratio === null || !activeWeight ? null : round2(100 * weight * ratio / activeWeight),
    maxPoints: ratio === null || !activeWeight ? 0 : round2(100 * weight / activeWeight),
    values,
    reason
  }));
}
function score(t, kinds, scores) {
  if (t.outcome === null) return null;
  const known = rawScoreParts(t, kinds, scores).filter((p) => p.ratio !== null);
  return Math.round(100 * known.reduce((s, p) => s + p.weight * p.ratio, 0) / known.reduce((s, p) => s + p.weight, 0));
}
const ORDER = ["owner", "ci", "review", "fix", "build", "push", "merge", "claimed", "queued"];
const share = (parts, whole2) => Object.fromEntries(Object.entries(parts).filter(([, n]) => n > 0).map(([k, n]) => [k, Math.round(n / whole2 * 1e3) / 1e3]));
function shares(t, now) {
  const end = t.end ?? now;
  const spans = ORDER.map((p) => [p, [].concat(t.phases[p]).filter((s) => s !== null)]);
  const cuts = [.../* @__PURE__ */ new Set([t.start, end, ...spans.flatMap(([, ss]) => ss.flatMap((s) => [s.start, s.end ?? end]))])].filter((c) => c >= t.start && c <= end).sort();
  const ms = {};
  for (const [i, a] of cuts.slice(0, -1).entries()) {
    const b = cuts[i + 1];
    const p = spans.find(([, ss]) => ss.some((s) => s.start <= a && (s.end ?? end) >= b))?.[0] ?? "wait";
    ms[p] = (ms[p] ?? 0) + Date.parse(b) - Date.parse(a);
  }
  const tokens = spentBy(t);
  const byPhase = {};
  for (const j of t.jobs) {
    const p = j.kind === "build" || j.kind === "fix" ? "build" : "fix";
    byPhase[p] = (byPhase[p] ?? 0) + (total(j.tokens) ?? 0);
  }
  return { time: share(ms, Date.parse(end) - Date.parse(t.start)), tokens: tokens === null ? null : share(byPhase, tokens) };
}
function main(args) {
  const { values } = parseArgs({ args, options: { json: { type: "boolean" }, since: { type: "string" } } });
  const from = values.since === void 0 ? "" : since(values.since);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const all = fold(read(tasksFile()));
  const kinds = medians(all);
  const { scores } = hookSettings().features;
  const tasks = all.filter((t) => t.end === null || t.end >= from).sort((a, b) => a.start.localeCompare(b.start)).map((t) => ({ ...t, score: score(t, kinds, scores), scoreParts: scoreParts(t, kinds, scores), shares: shares(t, now), tokens: tokenParts(t), waits: waits(t, now) }));
  if (values.json) return console.log(JSON.stringify(tasks, null, 2));
  if (!tasks.length) return console.log("no tasks");
  const rows2 = [["TASK", "OUTCOME", "SCORE", "START", "END", "CI RED/GREEN", "FINDINGS B/I/M", "FOLLOW-UPS", "QUESTIONS", "TOKENS"], ...tasks.map((t) => {
    const tokens = t.jobs.map((j) => total(j.tokens));
    return [
      `${t.repo}${t.issue === null ? "" : `#${t.issue}`}${t.pr === null ? "" : ` pr #${t.pr}`}`,
      t.outcome ?? "open",
      t.score === null ? "" : String(t.score),
      t.start.slice(0, 16),
      t.end?.slice(0, 16) ?? "",
      `${t.counts.ciRed}/${t.counts.ciGreen}`,
      `${t.counts.findings.blocking}/${t.counts.findings.important}/${t.counts.findings.minor}`,
      String(t.counts.followUps + t.counts.conflicts),
      String(t.counts.questions),
      tokens.some((n) => n === void 0) ? "not read" : String(tokens.reduce((s, n) => s + n, 0))
    ];
  })];
  const widths = rows2[0].map((_, i) => Math.max(...rows2.map((r) => r[i].length)));
  for (const r of rows2) console.log(r.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd());
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`tasks: ${e.message}`);
    process.exitCode = 1;
  }
}
export {
  ADDRESS_LINES,
  FIX_DAYS,
  REVERT_DAYS,
  botThreads,
  changedLines,
  closing,
  continued,
  findings,
  firstTry,
  fixesAfter,
  fold,
  grouped,
  hoursToMerge,
  median,
  medians,
  modelMismatch,
  read,
  reverts,
  roundGate,
  rounds,
  rows,
  scope,
  score,
  scoreParts,
  shares,
  since,
  tasksFile,
  tokenParts,
  tokensKnown,
  tokensOf,
  total,
  waits,
  within
};
