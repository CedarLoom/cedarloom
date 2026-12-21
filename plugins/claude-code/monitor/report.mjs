import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { hosted, runner } from "../core/registry.mjs";
import { hookSettings, resolveConfig, USAGE_REPO } from "../core/config.mjs";
import { stateFolder } from "../core/state.mjs";
import { holds, readLog } from "../shared/log.mjs";
import { fold, hoursToMerge, medians, read, rounds, score, shares, tokensKnown, total } from "../watcher/tasks.mjs";
const HELP = `Usage report data: the usage scan, the mishap log, the watcher's tasks and held starts as one JSON document.

node report.mjs [--since <period>] [--agent <agent>] [--project <name>] [--hash-projects]
  The options are those of scan.mjs. It prints {"scan", "mishaps", "tasks", "held"}: only what scan.mjs --json and
  mishap.mjs list --json print, the watcher's finished tasks: per task its day, outcome, repository, score, hours to merge
  and from the ready label to the merge, rounds to merge, phase shares, model, agent, tokens per agent and model, work class,
  issue and pull request; and the watcher log's held starts per reason. The ready label's time comes from GitHub through gh, one read per merged issue, for at most
  2 minutes; a failed read ends the reads. Each time read is kept in report-ready.json in the state folder and not read again.`;
const here = fileURLToPath(new URL(".", import.meta.url));
const hashed = (repo) => createHash("sha256").update(repo).digest("hex").slice(0, 12);
function json(script, args2) {
  const r = spawnSync(process.execPath, [join(here, script), ...args2], { encoding: "utf8", maxBuffer: 1 << 30, timeout: 6e5, killSignal: "SIGKILL", windowsHide: true });
  if (r.error) {
    console.error(`report: ${script}: ${r.error.message}`);
    process.exit(1);
  }
  if (r.status !== 0) {
    process.stderr.write(r.stderr);
    process.exit(r.status ?? 1);
  }
  return JSON.parse(r.stdout);
}
function most(rows, key) {
  const sums = /* @__PURE__ */ new Map();
  for (const r of rows) sums.set(key(r), (sums.get(key(r)) ?? 0) + r.input_tokens + r.output_tokens + r.cache_creation_input_tokens);
  return [...sums].filter(([, n]) => n > 0).sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
}
function spentOf(rows) {
  const sums = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const k = `${r.agent}\0${r.model}`;
    sums.set(k, { agent: r.agent, model: r.model, tokens: (sums.get(k)?.tokens ?? 0) + total([r]) });
  }
  return [...sums.values()];
}
const configs = /* @__PURE__ */ new Map();
const readyAt = (repo, issue, merged, ms) => {
  let cfg = configs.get(repo);
  if (!cfg) {
    const resolved = resolveConfig({ project: null, repo, skipProject: true });
    cfg = { label: resolved.labels.ready.toLowerCase(), providers: resolved.providers };
    configs.set(repo, cfg);
  }
  const events = hosted(cfg.providers, runner({ timeout: ms, maxBuffer: 1 << 20 })).issues.events(repo, issue, false);
  return events.filter((e) => e.event === "labeled" && e.label?.toLowerCase() === cfg.label && Date.parse(e.at) <= Date.parse(merged)).map((e) => e.at).sort().at(-1) ?? null;
};
const why = (e) => (e.stderr ? String(e.stderr).trim() : "").split("\n")[0] || (e instanceof Error ? e.message.split("\n")[0] : String(e));
function tasks(file, since, hash, reads) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const from = since ? new Date(2 * Date.parse(since) - Date.parse(now)).toISOString() : "";
  let unread = 0, stop = "";
  const all = fold(read(file));
  const kinds = medians(all);
  const { scores } = hookSettings().features;
  const rows = all.flatMap((t) => {
    if (!t.end || !t.outcome || t.end.slice(0, 10) > now.slice(0, 10) || t.end < from) return [];
    const named = USAGE_REPO.test(t.repo) ? t.repo.toLowerCase() : "";
    const repo = named && hash ? hashed(named) : named;
    const spent = t.jobs.flatMap((j) => j.tokens ?? []);
    const agent = most(spent, (r) => r.agent) ?? t.jobs.toSorted((a, b) => a.start.localeCompare(b.start)).find((j) => j.agent)?.agent ?? null;
    let labelled = null;
    if (t.outcome === "merged" && t.issue !== null && named && !named.startsWith("local/") && (reads.agent === void 0 || agent === reads.agent)) {
      const key = `${named}#${t.issue}@${t.end}`;
      if (reads.known.has(key)) labelled = reads.known.get(key) ?? null;
      else {
        const left = reads.until - Date.now();
        if (!stop && left <= 0) stop = "the reads ran out of time";
        if (stop) unread += 1;
        else try {
          labelled = reads.ready(named, t.issue, t.end, Math.min(left, 3e4));
          reads.known.set(key, labelled);
        } catch (e) {
          unread += 1;
          stop = `${named}#${t.issue}: ${why(e)}`;
        }
      }
    }
    return [{
      day: t.end.slice(0, 10),
      before: since !== null && t.end < since,
      outcome: t.outcome,
      repo: repo || null,
      score: score(t, kinds, scores),
      hours: hoursToMerge(t),
      lead: labelled === null ? null : (Date.parse(t.end) - Date.parse(labelled)) / 36e5,
      rounds: rounds(t),
      shares: shares(t, now),
      model: most(spent, (r) => r.model),
      agent,
      tokens: tokensKnown(t) ? spentOf(spent) : null,
      // A fix job's records (kind fix) can carry its owner issue: its fix decides.
      work: t.jobs.some((j) => j.kind === "fix") ? "fix" : t.issue !== null ? "issue" : "follow-up",
      issue: t.issue,
      pr: t.pr
    }];
  }).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0);
  if (unread) console.error(`report: the ready label of ${unread} merged issues not read, their hours from ready to merge left out: ${stop}`);
  return rows;
}
function held(dir, since) {
  let text = "";
  try {
    text = readLog(dir, since);
  } catch (e) {
    console.error(`report: the watcher log in ${dir} not read, no held starts shown: ${why(e)}`);
  }
  const counts = /* @__PURE__ */ new Map();
  for (const { at, kind } of holds(text)) if (!since || at >= since) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => a < b ? -1 : 1).map(([reason, count]) => ({ reason, count }));
}
function readyTimes(file) {
  let saved = {};
  try {
    saved = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") console.error(`report: ${file} not read, the ready labels are read again: ${why(e)}`);
  }
  const entries = saved !== null && typeof saved === "object" && !Array.isArray(saved) ? Object.entries(saved) : [];
  return new Map(entries.filter((e) => e[1] === null || typeof e[1] === "string"));
}
function report(args2) {
  const { values } = parseArgs({ args: args2, options: { since: { type: "string" }, agent: { type: "string" }, project: { type: "string" }, "hash-projects": { type: "boolean" } } });
  const scan = json("scan.mjs", ["--json", ...args2]);
  const dir = stateFolder();
  const readyFile = join(dir, "report-ready.json");
  const known = readyTimes(readyFile);
  const before = known.size;
  const rows = tasks(join(dir, "watcher", "tasks.jsonl"), scan.since, values["hash-projects"] === true, { ready: readyAt, agent: values.agent, until: Date.now() + 12e4, known });
  if (known.size > before) {
    mkdirSync(dir, { recursive: true, mode: 448 });
    writeFileSync(`${readyFile}.${process.pid}`, JSON.stringify(Object.fromEntries(known)));
    renameSync(`${readyFile}.${process.pid}`, readyFile);
  }
  const mishaps = json("mishap.mjs", ["list", "--json"]);
  if (values["hash-projects"]) for (const place of mishaps.causes.flatMap((c) => c.places)) place.repo &&= hashed(place.repo);
  const data = JSON.stringify({ scan, mishaps, tasks: values.agent === void 0 ? rows : rows.filter((r) => r.agent === values.agent), held: held(join(dir, "watcher"), scan.since) });
  process.stdout.write(`${data}
`);
}
const args = process.argv.slice(2);
try {
  if (args.includes("--help")) console.log(HELP);
  else report(args);
} catch (error) {
  if (!(error instanceof TypeError && "code" in error)) throw error;
  console.error(`report: ${error.message}`);
  process.exitCode = 1;
}
