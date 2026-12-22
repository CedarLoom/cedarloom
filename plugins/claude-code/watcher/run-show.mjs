import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { hookFreeGit } from "../core/git.mjs";
import { help } from "../core/help.mjs";
import { ArtifactRefused, listRuns, readArtifact, readJournal, reduceRun, validateRunId } from "../core/journal.mjs";
import { freshness } from "../core/verdict.mjs";
import { cloneOf, JOBS, loader, NOTES, PULLS, watchEntries } from "./common.mjs";
import { since } from "./tasks.mjs";
import { escaped, printableJson } from "../core/policy.mjs";
import { refOf } from "./queue.mjs";
const USAGE = "usage: node watcher/run-show.mjs show <runId> [--json] | list [--since <t>] [--json] | artifact <runId> <artifactId>";
class BadInput extends Error {
}
const readPulls = () => {
  try {
    return JSON.parse(readFileSync(PULLS, "utf8")).pulls ?? {};
  } catch {
    return {};
  }
};
const readHolds = () => {
  try {
    const notes = JSON.parse(readFileSync(NOTES, "utf8"));
    return new Map(notes.filter((n) => n.hold !== null).map((n) => [n.key.toLowerCase(), { at: n.at, text: n.text }]));
  } catch {
    return /* @__PURE__ */ new Map();
  }
};
const readAsked = () => {
  try {
    return new Map(JSON.parse(readFileSync(JOBS, "utf8")).flatMap((j) => j.asked && !j.handled && j.flow ? [[j.flow.run, { job: j.job, since: j.waited?.findLast((w) => w.cause === "owner")?.from ?? null }]] : []));
  } catch {
    return /* @__PURE__ */ new Map();
  }
};
const NO_WORKER = ["script", "gate", "end", "parallel"];
const waitingOf = (s, head, holds, asked) => {
  if (s.status !== "open") return null;
  const openQuestion = Object.values(s.questions).findLast((q) => q.status === "open");
  if (openQuestion) return { kind: "question", reason: openQuestion.prompt };
  const step = s.steps.findLast((t) => t.status === "running");
  const gate = Object.values(s.gates).filter((g) => g.status === "open" && (g.step !== void 0 ? g.step === step?.step : head !== null && g.headSha === head)).at(-1);
  if (gate) return { kind: "gate", reason: gate.summary ?? `${gate.kind} gate at ${gate.headSha}` };
  const line = holds.get(`${s.repo ?? ""} flow run ${s.runId}`.toLowerCase());
  const since2 = Math.max(Date.parse(s.startedAt ?? "") || 0, ...s.steps.filter((t) => !NO_WORKER.includes(t.kind)).map((t) => Date.parse(t.startedAt)).filter((t) => !Number.isNaN(t)));
  const hold = line && Date.parse(line.at) >= since2 ? { kind: "hold", reason: line.text } : null;
  const worker = asked.get(s.runId);
  if (worker !== void 0 && !(hold && line && worker.since !== null && Date.parse(line.at) >= Date.parse(worker.since))) return { kind: "question", reason: `worker ${worker.job} asked a question and waits for its answer` };
  return hold;
};
const headShaOf = (pulls) => (run) => {
  if (run.repo === null || run.pr === null) return null;
  const key = `${run.repo}#${run.pr}`.toLowerCase();
  const head = Object.entries(pulls).find(([k]) => k.toLowerCase() === key)?.[1]?.headRefOid;
  return typeof head === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ? head : null;
};
function currents(pulls) {
  let paths;
  const gits = /* @__PURE__ */ new Map();
  const heads = /* @__PURE__ */ new Map();
  const gitOf = (repo) => {
    if (!gits.has(repo)) {
      try {
        paths ??= watchEntries(loader([]).watch);
      } catch {
        paths = null;
      }
      let git = null;
      try {
        const clone = paths && cloneOf(repo, paths.get(repo.toLowerCase())?.[1], false);
        if (clone) git = hookFreeGit(clone);
      } catch {
      }
      gits.set(repo, git);
    }
    return gits.get(repo) ?? null;
  };
  const headOf = (repo, n) => {
    const key = `${repo}#${n}`.toLowerCase();
    if (!heads.has(key)) {
      const pr = Object.entries(pulls).find(([k]) => k.toLowerCase() === key)?.[1];
      const head = pr?.headRefOid, base = pr?.baseRefName, git = gitOf(repo.toLowerCase());
      let of = null;
      if (git && typeof head === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(head) && typeof base === "string") {
        try {
          const at = { headSha: head, baseSha: git("merge-base", head, `refs/remotes/origin/${base}`).trim(), treeSha: git("rev-parse", "--verify", `${head}^{tree}`).trim() };
          of = (v) => v.treeSha === at.treeSha && v.baseSha === at.baseSha || freshness(git, v, at, { recheckShare: 0, sensitive: (files) => files }).result === "carry";
        } catch {
        }
      }
      heads.set(key, of);
    }
    return heads.get(key) ?? null;
  };
  return (run) => {
    const of = run.repo === null || run.pr === null ? null : headOf(run.repo, run.pr);
    return of ? (v) => of(v) : () => null;
  };
}
const judged = (s, current) => {
  if (!s.verdicts.length) return [];
  const of = current(s);
  return s.verdicts.map((v) => ({ ...v, current: of(v) }));
};
const ref = (s) => [s.repo, s.issue === null ? null : `issue ${s.tracker === null ? `#${s.issue}` : refOf(s.tracker, s.issue, s.key)}`, s.pr === null ? null : `pr #${s.pr}`, s.branch].filter((x) => x !== null).join(", ");
function summary(s) {
  const minutes = (ms) => ms === null ? "" : ` (${Math.round(ms / 6e4)} min)`;
  return [
    `run ${s.runId}: ${s.status}${s.outcome === null ? "" : `, ${s.outcome}`}${s.reason === null ? "" : `: ${s.reason}`}`,
    `template ${s.template ?? "none"}, risk ${s.risk ?? "unknown"}${ref(s) ? `, ${ref(s)}` : ""}`,
    ...s.batch === null ? [] : [`batch: with ${s.batch.issues.map((n) => `#${n}`).join(", ")}, at most ${s.batch.hardFiles} changed files`],
    `started ${s.startedAt ?? "never"}${s.endedAt === null ? "" : `, ended ${s.endedAt}`}`,
    `steps: ${s.steps.map((t) => `${t.step} ${t.status}${minutes(t.durationMs ?? null)}`).join(", ") || "none"}`,
    `claim: ${s.claim.active ? `held by ${s.claim.holder}, generation ${s.claim.generation}` : "none"}`,
    `verdicts: ${s.verdicts.map((v) => `${v.reviewer} ${v.verdict}${v.reason ? `: ${v.reason}` : ""}`).join(", ") || "none"}`,
    `gates: ${Object.values(s.gates).map((g) => `${g.kind} ${g.status} at ${g.headSha}`).join(", ") || "none"}`,
    ...Object.keys(s.questions).length ? [`questions: ${Object.values(s.questions).map((q) => `${q.questionId} ${q.status}${q.answer ? ` (${q.answer})` : ""}`).join(", ")}`] : [],
    `artifacts: ${s.artifacts.length}`
  ];
}
const utc = (at) => at.endsWith("Z") ? at : new Date(at).toISOString();
const utcOpt = (at) => at === null ? null : utc(at);
const listed = (s, current, headSha, holds, asked) => ({
  runId: s.runId,
  repo: s.repo,
  tracker: s.tracker,
  issue: s.issue,
  pr: s.pr,
  template: s.template,
  risk: s.risk,
  step: s.status === "open" && s.steps.findLast((t) => t.status === "running")?.step || null,
  status: s.status,
  outcome: s.outcome,
  startedAt: utcOpt(s.startedAt),
  endedAt: utcOpt(s.endedAt),
  trigger: s.trigger,
  parentRunId: s.parentRunId,
  chainOf: s.chainOf,
  next: s.next,
  agent: s.agent,
  headSha: headSha(s),
  waiting: waitingOf(s, headSha(s), holds, asked),
  steps: s.steps.map((t) => ({ step: t.step, status: t.status, startedAt: utc(t.startedAt), endedAt: utcOpt(t.endedAt) })),
  claim: { ...s.claim, acquiredAt: utcOpt(s.claim.acquiredAt), releasedAt: utcOpt(s.claim.releasedAt) },
  verdicts: judged(s, current).map((v) => ({ ...v, recordedAt: utc(v.recordedAt) })),
  gates: Object.fromEntries(Object.entries(s.gates).map(([k, g]) => [k, { ...g, openedAt: utc(g.openedAt), resolvedAt: utcOpt(g.resolvedAt) }]))
});
function list(sinceText, json, out) {
  let from = NaN;
  try {
    if (sinceText !== void 0) from = Date.parse(since(sinceText));
  } catch (e) {
    throw new BadInput(e.message);
  }
  const { runs, unreadable } = listRuns();
  const pulls = json ? readPulls() : {};
  const current = json ? currents(pulls) : () => () => null;
  const picked = runs.filter((r) => r.startedAt !== null && (r.status === "open" || Date.parse(r.endedAt ?? "") >= from));
  const holds = json ? readHolds() : /* @__PURE__ */ new Map(), asked = json ? readAsked() : /* @__PURE__ */ new Map();
  const shown = picked.map((r) => listed(r, current, headShaOf(pulls), holds, asked));
  if (json) out(printableJson({ runs: shown, unreadable }));
  else {
    for (const [i, r] of shown.entries()) out(escaped(`${r.runId} ${r.status}: ${[ref({ ...picked[i], branch: null }), r.step === null ? null : `step ${r.step}`].filter((x) => x).join(", ")}`));
    for (const u of unreadable) console.error(escaped(`${u.runId}: unreadable: ${u.error}`));
  }
  return 0;
}
function artifact(runId, id, write) {
  let bytes;
  try {
    validateRunId(runId);
  } catch (e) {
    throw new BadInput(e.message);
  }
  try {
    bytes = readArtifact(runId, id);
  } catch (e) {
    throw e instanceof ArtifactRefused ? new BadInput(e.message) : e;
  }
  write(bytes);
  return 0;
}
function runCli(argv, out) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: "boolean" }, since: { type: "string" } } });
  } catch {
    throw new BadInput(USAGE);
  }
  const { values: { json = false, since: sinceText }, positionals } = parsed;
  const [sub, id, artifactId] = positionals;
  if (sub === "list" && positionals.length === 1) return list(sinceText, json, out);
  if (sub === "artifact" && id !== void 0 && artifactId !== void 0 && positionals.length === 3 && !json && sinceText === void 0) return artifact(id, artifactId, (b) => process.stdout.write(b));
  if (sub !== "show" || id === void 0 || positionals.length !== 2 || sinceText !== void 0) throw new BadInput(USAGE);
  try {
    validateRunId(id);
  } catch (e) {
    throw new BadInput(e.message);
  }
  const { events, recoveredTail } = readJournal(id);
  if (!events.length) throw new Error(recoveredTail ? `run ${id}: no complete events, only a torn line` : `run ${id}: not found`);
  const state = reduceRun(id, json ? events.map((e) => ({ ...e, at: utc(e.at) })) : events);
  if (json) {
    const pulls = readPulls();
    out(printableJson({ state: { ...state, headSha: headShaOf(pulls)(state), verdicts: judged(state, currents(pulls)) }, events, recoveredTail }));
  } else for (const line of summary(state)) out(escaped(line));
  return 0;
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), console.log);
  } catch (e) {
    console.error(escaped(e.message.split("\n")[0] ?? ""));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
