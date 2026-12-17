// The run journals in the watcher's state folder (core/journal.mts, docs/decisions/0013-flow-templates-and-run-journal.md), for
// `cedarloom run`.
// Usage: node watcher/run-show.mts show <runId> [--json] | list [--since <t>] [--json] | artifact <runId> <artifactId>
// show prints one run: with --json {"state": <its reduced RunState>, "events": [<its journal events>], "recoveredTail": <whether a torn
// last line was left out>}, else a summary; each verdict of the JSON carries current (currents). list prints each open run and each run that ended since --since (tasks.mts since): with
// --json {"runs": [<its listed state>], "unreadable": [{"runId", "error"}]}, else a line per run. artifact writes the bytes of a recorded
// artifact (journal.mts readArtifact). Exit 0 ok, 1 no such run for show, a journal with no complete event or one it cannot read, 2 bad
// input or an artifact refused (ArtifactRefused).
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hookFreeGit } from '../core/git.mts';
import { help } from '../core/help.mts';
import { ArtifactRefused, listRuns, readArtifact, readJournal, reduceRun, validateRunId, type RunState, type VerdictState } from '../core/journal.mts';
import { freshness } from '../core/verdict.mts';
import { cloneOf, loader, PULLS, watchEntries } from './common.mts';
import { since } from './tasks.mts';
import { escaped, printableJson } from './policy.mjs';

const USAGE = 'usage: node watcher/run-show.mts show <runId> [--json] | list [--since <t>] [--json] | artifact <runId> <artifactId>';

class BadInput extends Error {}

// Whether a verdict of a run holds at the head of its pull request the watcher last saw (pulls.json): given on that head's tree, or
// carried over a clean merge of the default branch (verdict.mts freshness, as the merge check reads it), in the repository's clone with
// the refs the watcher's fetch left; null for a run without a pull request, or where pulls.json, the clone or the head cannot be read.
function currents(): (run: RunState) => (v: VerdictState) => boolean | null {
  let pulls: Record<string, { headRefOid?: unknown; baseRefName?: unknown }> = {};
  try { pulls = (JSON.parse(readFileSync(PULLS, 'utf8')) as { pulls?: typeof pulls }).pulls ?? {}; } catch { /* none read: every head unknown */ }
  let paths: Map<string, [string, string | undefined]> | undefined;
  return (run) => {
    const pr = run.repo === null || run.pr === null ? undefined : Object.entries(pulls).find(([k]) => k.toLowerCase() === `${run.repo}#${run.pr}`.toLowerCase())?.[1];
    const head = pr?.headRefOid, base = pr?.baseRefName;
    if (run.repo === null || typeof head !== 'string' || typeof base !== 'string') return () => null;
    let at: { headSha: string; baseSha: string; treeSha: string }, git: (...args: string[]) => string;
    try {
      paths ??= watchEntries(loader([]).watch);
      const clone = cloneOf(run.repo, paths.get(run.repo.toLowerCase())?.[1], false);
      if (clone === undefined) return () => null;
      git = hookFreeGit(clone);
      at = { headSha: head, baseSha: git('merge-base', head, `refs/remotes/origin/${base}`).trim(), treeSha: git('rev-parse', '--verify', `${head}^{tree}`).trim() };
    } catch { return () => null; }
    // recheckShare 0: a tree that does not carry reads as not current, whatever a recheck would allow.
    return (v) => v.treeSha === at.treeSha || freshness(git, v, at, { recheckShare: 0, sensitive: (files) => files }).result === 'carry';
  };
}
// A run's verdicts, each with current (currents).
const judged = (s: RunState, current: ReturnType<typeof currents>) => { const of = current(s); return s.verdicts.map((v) => ({ ...v, current: of(v) })); };

const ref = (s: Pick<RunState, 'repo' | 'issue' | 'pr' | 'branch'>) => [s.repo, s.issue === null ? null : `issue #${s.issue}`, s.pr === null ? null : `pr #${s.pr}`, s.branch].filter((x) => x !== null).join(', ');

// A run's summary, a line per part.
function summary(s: RunState): string[] {
  const minutes = (ms: number | null) => (ms === null ? '' : ` (${Math.round(ms / 60_000)} min)`);
  return [
    `run ${s.runId}: ${s.status}${s.outcome === null ? '' : `, ${s.outcome}`}${s.reason === null ? '' : `: ${s.reason}`}`,
    `template ${s.template ?? 'none'}, risk ${s.risk ?? 'unknown'}${ref(s) ? `, ${ref(s)}` : ''}`,
    `started ${s.startedAt ?? 'never'}${s.endedAt === null ? '' : `, ended ${s.endedAt}`}`,
    `steps: ${s.steps.map((t) => `${t.step} ${t.status}${minutes(t.durationMs ?? null)}`).join(', ') || 'none'}`,
    `claim: ${s.claim.active ? `held by ${s.claim.holder}, generation ${s.claim.generation}` : 'none'}`,
    `verdicts: ${s.verdicts.map((v) => `${v.reviewer} ${v.verdict}`).join(', ') || 'none'}`,
    `artifacts: ${s.artifacts.length}`,
  ];
}

// A run as list gives it: its reduced state's ID, task, flow, current step (the newest running one of an open run, else null), status,
// claim, verdicts and gates.
const listed = (s: RunState, current: ReturnType<typeof currents>) => ({ runId: s.runId, repo: s.repo, issue: s.issue, pr: s.pr, template: s.template, risk: s.risk, step: (s.status === 'open' && s.steps.findLast((t) => t.status === 'running')?.step) || null, status: s.status, claim: s.claim, verdicts: judged(s, current), gates: s.gates });

function list(args: string[], out: (line: string) => void): number {
  const json = args.at(-1) === '--json', flags = json ? args.slice(0, -1) : args;
  if (flags.length && (flags.length !== 2 || flags[0] !== '--since')) throw new BadInput(USAGE);
  let from = NaN;
  try { if (flags.length) from = Date.parse(since(flags[1] ?? '')); } catch (e) { throw new BadInput((e as Error).message); }
  const { runs, unreadable } = listRuns();
  // A run folder without run.started is one being made, or one whose start was never written.
  const current = currents();
  const shown = runs.filter((r) => r.startedAt !== null && (r.status === 'open' || Date.parse(r.endedAt ?? '') >= from)).map((r) => listed(r, current));
  if (json) out(printableJson({ runs: shown, unreadable }));
  else {
    for (const r of shown) out(escaped(`${r.runId} ${r.status}: ${[ref({ ...r, branch: null }), r.step === null ? null : `step ${r.step}`].filter((x) => x).join(', ')}`));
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
  const [sub, id, ...rest] = argv;
  if (sub === 'list') return list(argv.slice(1), out);
  if (sub === 'artifact' && id !== undefined && rest.length === 1) return artifact(id, rest[0] ?? '', (b) => process.stdout.write(b));
  const json = rest.length === 1 && rest[0] === '--json';
  if (sub !== 'show' || id === undefined || (rest.length && !json)) throw new BadInput(USAGE);
  try { validateRunId(id); } catch (e) { throw new BadInput((e as Error).message); }
  const { events, recoveredTail } = readJournal(id);
  if (!events.length) throw new Error(recoveredTail ? `run ${id}: no complete events, only a torn line` : `run ${id}: not found`);
  const state = reduceRun(id, events);
  if (json) out(printableJson({ state: { ...state, verdicts: judged(state, currents()) }, events, recoveredTail }));
  else for (const line of summary(state)) out(escaped(line));
  return 0;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), console.log);
  } catch (e) {
    console.error(escaped((e as Error).message.split('\n')[0] ?? ''));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
