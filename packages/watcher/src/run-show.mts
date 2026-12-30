// The run journals in the watcher's state folder (packages/flow/src/journal.mts, docs/decisions/0013-flow-templates-and-run-journal.md), for
// `cedarloom run`.
// Usage: node run-show.mts show <runId> [--json] | list [--since <t>] [--json] | artifact <runId> <artifactId>
// show prints one run: with --json {"state": <its reduced RunState, each time in UTC>, "events": [<its journal events>], "recoveredTail": <whether a torn
// last line was left out>}, else a summary; each verdict of the JSON carries current (currents). list prints each open run and each run that ended since --since (tasks.mts since): with
// --json {"runs": [<its listed state>], "unreadable": [{"runId", "error"}]}, else a line per run. artifact writes the bytes of a recorded
// artifact (journal.mts readArtifact). Exit 0 ok, 1 no such run for show, a journal with no complete event or one it cannot read, 2 bad
// input or an artifact refused (ArtifactRefused).
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { hookFreeGit } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { ArtifactRefused, listRuns, readArtifact, readJournal, reduceRun, validateRunId, type RunState, type VerdictState } from '@cedarloom/flow/journal';
import { freshness } from '@cedarloom/config/verdict';
import { baseCommitsOf } from './runs/scripts.mts';
import { cloneOf, JOBS, loader, NOTES, PULLS, readJobs, watchEntries } from './common.mts';
import { unsandboxed } from './run-journal.mts';
import { since } from './tasks.mts';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { Failure, report } from '@cedarloom/shared/failure';
import { refOf } from './queue.mts';

const USAGE = 'usage: node run-show.mts show <runId> [--json] | list [--since <t>] [--json] | artifact <runId> <artifactId>';

class BadInput extends Error {}

type Pulls = Record<string, { headRefOid?: unknown; baseRefName?: unknown }>;
const readPulls = (): Pulls => {
  try { return (JSON.parse(readFileSync(PULLS, 'utf8')) as { pulls?: Pulls }).pulls ?? {}; } catch { return {}; /* none read: every head unknown */ }
};
// The watcher's newest line of each flow run (notes.json, keyed `<repo> flow run <runId>`) that says a start is held: its text and
// time, by that key in lower case; none where the file cannot be read.
type Holds = Map<string, { at: string; text: string }>;
const readHolds = (): Holds => {
  try {
    const notes = JSON.parse(readFileSync(NOTES, 'utf8')) as { key: string; at: string; text: string; hold: string | null }[];
    return new Map(notes.filter((n) => n.hold !== null).map((n) => [n.key.toLowerCase(), { at: n.at, text: n.text }]));
  } catch { return new Map(); /* no line read: no hold known */ }
};
// The workers of flow runs that asked a question and wait for its answer (jobs.json), by run, with when their newest wait for the owner
// began (null for none recorded); an unwatched wait is no question asked. None where the file cannot be read.
type Asked = Map<string, { job: string; since: string | null }>;
const readAsked = (): Asked => {
  try { return new Map((JSON.parse(readFileSync(JOBS, 'utf8')) as { job: string; asked?: boolean; handled?: boolean; waited?: { cause: string; from: string }[]; flow?: { run: string } }[]).flatMap((j) => (j.asked && !j.handled && j.flow ? [[j.flow.run, { job: j.job, since: j.waited?.findLast((w) => w.cause === 'owner')?.from ?? null }] as const] : []))); } catch { return new Map(); /* no job read: no question known */ }
};
// What an open run waits for, null for an ended run and while nothing is known to hold it: an open gate of its running step, or one of
// no step (an owner gate) at the head its pull request has; else the watcher's newest held line of it since it or its newest step that
// takes a worker started (a script, gate, end or parallel step takes none, so its start resolves no held one),
// where it is newer than its asked worker's wait (an answer taken whose continue is held); else that worker's unanswered question; else
// that held line. A step's end leaves a held line standing: a sibling's start would have replaced it.
const NO_WORKER = ['script', 'gate', 'end', 'parallel'];
const waitingOf = (s: RunState, head: string | null, holds: Holds, asked: Asked): { kind: 'gate' | 'question' | 'hold'; reason: string } | null => {
  if (s.status !== 'open') return null;
  const openQuestion = Object.values(s.questions).findLast((q) => q.status === 'open');
  if (openQuestion) return { kind: 'question', reason: openQuestion.prompt };
  const step = s.steps.findLast((t) => t.status === 'running');
  const gate = Object.values(s.gates).filter((g) => g.status === 'open' && (g.step !== undefined ? g.step === step?.step : head !== null && g.headSha === head)).at(-1);
  if (gate) return { kind: 'gate', reason: gate.summary ?? `${gate.kind} gate at ${gate.headSha}` };
  const line = holds.get(`${s.repo ?? ''} flow run ${s.runId}`.toLowerCase());
  const since = Math.max(Date.parse(s.startedAt ?? '') || 0, ...s.steps.filter((t) => !NO_WORKER.includes(t.kind)).map((t) => Date.parse(t.startedAt)).filter((t) => !Number.isNaN(t)));
  const hold = line && Date.parse(line.at) >= since ? { kind: 'hold' as const, reason: line.text } : null;
  const worker = asked.get(s.runId);
  if (worker !== undefined && !(hold && line && worker.since !== null && Date.parse(line.at) >= Date.parse(worker.since))) return { kind: 'question', reason: `worker ${worker.job} asked a question and waits for its answer` };
  return hold;
};
// A run's gates, without an open owner gate of no step (run-journal.mts ownerGate) on another head than the one its pull request has
// (head, null where unknown): no answer there merges anything.
const gatesAt = (s: RunState, head: string | null): RunState['gates'] =>
  Object.fromEntries(Object.entries(s.gates).filter(([, g]) => g.status !== 'open' || g.kind !== 'owner' || g.step !== undefined || head === null || g.headSha === head));
// Why `gate approve|reject` would refuse an answer at an open gate of this run (run-journal.mts unsandboxed), null where it would not
// or the run has none. None where jobs.json cannot be read: the command says so.
const gateRefusalOf = (s: RunState): string | null => {
  if (s.status !== 'open' || !Object.values(s.gates).some((g) => g.status === 'open')) return null;
  try { return unsandboxed(readJobs().jobs, s.startedAt ?? ''); } catch { return null; }
};
// The head commit of a run's pull request as the watcher last saw it (pulls.json), null for a run without a pull request or one not seen.
const headShaOf = (pulls: Pulls) => (run: Pick<RunState, 'repo' | 'pr'>): string | null => {
  if (run.repo === null || run.pr === null) return null;
  const key = `${run.repo}#${run.pr}`.toLowerCase();
  const head = Object.entries(pulls).find(([k]) => k.toLowerCase() === key)?.[1]?.headRefOid;
  return typeof head === 'string' && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ? head : null;
};
// Whether a verdict of a run holds at the head of its pull request the watcher last saw (pulls.json), as the merge check's standing
// reads it (verdict.mts): given on that head's tree and merge base, or carried over a clean merge of the base branch (freshness), in the
// repository's clone with the refs the watcher's fetch left; null for a run without a pull request, or where pulls.json, the config, the
// clone or the head cannot be read. Each repository's clone and each pull request's head are read once.
function currents(pulls: Pulls): (run: RunState) => (v: VerdictState) => boolean | null {
  let paths: Map<string, [string, string | undefined]> | null | undefined;
  const gits = new Map<string, ((...args: string[]) => string) | null>();
  const heads = new Map<string, ((v: VerdictState) => boolean) | null>();
  const gitOf = (repo: string) => {
    if (!gits.has(repo)) {
      try { paths ??= watchEntries(loader()); } catch { paths = null; }
      let git: ((...args: string[]) => string) | null = null;
      try {
        const clone = paths && cloneOf(repo, paths.get(repo.toLowerCase())?.[1], false);
        if (clone) git = hookFreeGit(clone);
      } catch { /* another origin, or no git */ }
      gits.set(repo, git);
    }
    return gits.get(repo) ?? null;
  };
  const headOf = (repo: string, n: number) => {
    const key = `${repo}#${n}`.toLowerCase();
    if (!heads.has(key)) {
      const pr = Object.entries(pulls).find(([k]) => k.toLowerCase() === key)?.[1];
      const head = pr?.headRefOid, base = pr?.baseRefName, git = gitOf(repo.toLowerCase());
      let of: ((v: VerdictState) => boolean) | null = null;
      if (git && typeof head === 'string' && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(head) && typeof base === 'string') {
        try {
          const at = { headSha: head, baseSha: git('merge-base', head, `refs/remotes/origin/${base}`).trim(), treeSha: git('rev-parse', '--verify', `${head}^{tree}`).trim() };
          // recheckShare 0: a tree that does not carry reads as not current, whatever a recheck would allow.
          of = (v) => (v.treeSha === at.treeSha && v.baseSha === at.baseSha) || freshness(git, v, at, { recheckShare: 0, sensitive: (files) => files }).result === 'carry';
        } catch { /* the head or the base not fetched */ }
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
// A run's verdicts, each with current (currents).
const judged = (s: RunState, current: ReturnType<typeof currents>) => { if (!s.verdicts.length) return []; const of = current(s); return s.verdicts.map((v) => ({ ...v, current: of(v) })); };

const ref = (s: Pick<RunState, 'repo' | 'issue' | 'tracker' | 'key' | 'pr' | 'branch'>) => [s.repo, s.issue === null ? null : `issue ${s.tracker === null ? `#${s.issue}` : refOf(s.tracker, s.issue, s.key)}`, s.pr === null ? null : `pr #${s.pr}`, s.branch].filter((x) => x !== null).join(', ');

// The default branch's commits on the files the run changed, as its last stale check found them (runs/scripts.mts).
function baseCommits(s: RunState): string[] {
  try {
    const found = baseCommitsOf(s);
    return found === null ? [] : [`default branch commits on its files, ${found.at}:`, ...found.text.trimEnd().split('\n').map((l) => `  ${l}`)];
  } catch (e) { return [`default branch commits on its files: not read: ${(e as Error).message}`]; }
}
// A run's summary, a line per part.
function summary(s: RunState): string[] {
  const minutes = (ms: number | null) => (ms === null ? '' : ` (${Math.round(ms / 60_000)} min)`);
  return [
    `run ${s.runId}: ${s.status}${s.outcome === null ? '' : `, ${s.outcome}`}${s.reason === null ? '' : `: ${s.reason}`}`,
    `template ${s.template ?? 'none'}, risk ${s.risk ?? 'unknown'}${ref(s) ? `, ${ref(s)}` : ''}`,
    ...(s.batch === null ? [] : [`batch: with ${s.batch.issues.map((n) => `#${n}`).join(', ')}, at most ${s.batch.hardFiles} changed files`]),
    `started ${s.startedAt ?? 'never'}${s.endedAt === null ? '' : `, ended ${s.endedAt}`}`,
    `steps: ${s.steps.map((t) => `${t.step} ${t.status}${minutes(t.durationMs ?? null)}`).join(', ') || 'none'}`,
    `claim: ${s.claim.active ? `held by ${s.claim.holder}, generation ${s.claim.generation}` : 'none'}`,
    `verdicts: ${s.verdicts.map((v) => `${v.reviewer} ${v.verdict}${v.reason ? `: ${v.reason}` : ''}${v.surface ? ` (new public surface: ${v.surface.join(' ') || 'none'})` : ''}`).join(', ') || 'none'}`,
    `gates: ${Object.values(s.gates).map((g) => `${g.kind} ${g.status} at ${g.headSha}`).join(', ') || 'none'}`,
    ...(Object.keys(s.questions).length ? [`questions: ${Object.values(s.questions).map((q) => `${q.questionId} ${q.status}${q.answer ? ` (${q.answer})` : ''}`).join(', ')}`] : []),
    ...baseCommits(s),
    `artifacts: ${s.artifacts.length}`,
  ];
}

// The JSON contract (cli/contract/run-list.schema.json) and the app's reader of run show require UTC Z timestamps, while the journal accepts numeric offsets.
const utc = (at: string) => (at.endsWith('Z') ? at : new Date(at).toISOString());
const utcOpt = (at: string | null) => (at === null ? null : utc(at));

// The steps an open run runs now, by name: the branches' of a parallel step in its place, and a fanOut step once.
const runningSteps = (s: RunState): string[] => {
  const running = s.status === 'open' ? s.steps.filter((t) => t.status === 'running') : [];
  const inside = running.filter((t) => t.kind !== 'parallel');
  return [...new Set((inside.length ? inside : running).map((t) => t.step))];
};
// A run as list gives it: its reduced state's ID, task (its repository, outside tracker, issue and pull request), flow, current step
// (the newest running one of an open run, else null), status, outcome, start and end, trigger, the run it follows and the flow chain it
// is a link of with the flows still to run after it, agent, head commit, what it waits for (waitingOf), steps, claim, verdicts and gates, with
// timestamps normalized to UTC Z for the JSON contract.
const listed = (s: RunState, current: ReturnType<typeof currents>, head: string | null, holds: Holds, asked: Asked) => ({
  runId: s.runId,
  repo: s.repo,
  tracker: s.tracker,
  issue: s.issue,
  pr: s.pr,
  template: s.template,
  risk: s.risk,
  step: (s.status === 'open' && s.steps.findLast((t) => t.status === 'running')?.step) || null,
  status: s.status,
  outcome: s.outcome,
  startedAt: utcOpt(s.startedAt),
  endedAt: utcOpt(s.endedAt),
  trigger: s.trigger,
  parentRunId: s.parentRunId,
  chainOf: s.chainOf,
  next: s.next,
  agent: s.agent,
  headSha: head,
  waiting: waitingOf(s, head, holds, asked),
  steps: s.steps.map((t) => ({ step: t.step, kind: t.kind, status: t.status, startedAt: utc(t.startedAt), endedAt: utcOpt(t.endedAt) })),
  claim: { ...s.claim, acquiredAt: utcOpt(s.claim.acquiredAt), releasedAt: utcOpt(s.claim.releasedAt) },
  // A listing keeps the counts of each verdict: its findings' texts are read one run at a time.
  verdicts: judged(s, current).map((v) => ({ ...v, items: undefined, cut: undefined, recordedAt: utc(v.recordedAt) })),
  gates: Object.fromEntries(Object.entries(gatesAt(s, head)).map(([k, g]) => [k, { ...g, openedAt: utc(g.openedAt), resolvedAt: utcOpt(g.resolvedAt) }])),
  gateRefusal: gateRefusalOf({ ...s, gates: gatesAt(s, head) }),
});

function list(sinceText: string | undefined, json: boolean, out: (line: string) => void): number {
  let from = NaN;
  try { if (sinceText !== undefined) from = Date.parse(since(sinceText)); } catch (e) { throw new BadInput((e as Error).message); }
  const { runs, unreadable } = listRuns();
  // A run folder without run.started is one being made, or one whose start was never written.
  // Text output names no verdict, so it reads no head.
  const pulls = json ? readPulls() : {};
  const current = json ? currents(pulls) : () => () => null;
  const picked = runs.filter((r) => r.startedAt !== null && (r.status === 'open' || Date.parse(r.endedAt ?? '') >= from));
  const holds = json ? readHolds() : new Map(), asked: Asked = json ? readAsked() : new Map();
  const shown = picked.map((r) => listed(r, current, headShaOf(pulls)(r), holds, asked));
  if (json) out(printableJson({ runs: shown, unreadable }));
  else {
    if (!shown.length) out(`no open run${sinceText === undefined ? '' : ', and none that ended since then'}`);
    for (const r of picked) {
      const steps = runningSteps(r);
      out(escaped(`${r.runId} ${r.status}: ${[ref({ ...r, branch: null }), steps.length ? `step${steps.length > 1 ? 's' : ''} ${steps.join(', ')}` : null].filter((x) => x).join(', ')}`));
    }
    for (const u of unreadable) console.error(escaped(`${u.runId}: unreadable: ${u.error}`));
  }
  return 0;
}

function artifact(runId: string, id: string, write: (bytes: Buffer) => void): number {
  let bytes: Buffer;
  try { validateRunId(runId); } catch (e) { throw new BadInput((e as Error).message); }
  try { bytes = readArtifact(runId, id); } catch (e) { throw e instanceof ArtifactRefused ? new BadInput(e.message) : e; }
  write(bytes);
  return 0;
}

function runCli(argv: string[], out: (line: string) => void): number {
  let parsed;
  try { parsed = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' }, since: { type: 'string' } } }); } catch { throw new BadInput(USAGE); }
  const { values: { json = false, since: sinceText }, positionals } = parsed;
  const [sub, id, artifactId] = positionals;
  if (sub === 'list' && positionals.length === 1) return list(sinceText, json, out);
  if (sub === 'artifact' && id !== undefined && artifactId !== undefined && positionals.length === 3 && !json && sinceText === undefined) return artifact(id, artifactId, (b) => process.stdout.write(b));
  if (sub !== 'show' || id === undefined || positionals.length !== 2 || sinceText !== undefined) throw new BadInput(USAGE);
  try { validateRunId(id); } catch (e) { throw new BadInput((e as Error).message); }
  const { events, recoveredTail } = readJournal(id);
  if (!events.length) throw recoveredTail ? new Error(`run ${id}: no complete events, only a torn line`) : new Failure(`run ${id}: not found`, { code: 'run.unknown', params: { run: id } });
  const state = reduceRun(id, json ? events.map((e) => ({ ...e, at: utc(e.at) })) : events);
  if (json) {
    const pulls = readPulls();
    out(printableJson({ state: { ...state, headSha: headShaOf(pulls)(state), verdicts: judged(state, currents(pulls)) }, events, recoveredTail }));
  }
  else for (const line of summary(state)) out(escaped(line));
  return 0;
}

if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), console.log);
  } catch (e) {
    report(e, e instanceof BadInput);
    console.error(escaped((e as Error).message.split('\n')[0] ?? ''));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
