// cedarloom task: one task record in full, with the workers on it now.
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { ago, table } from '../table.mts';
import { sum } from '../task-costs.mts';
import { jobsNow, jobsOn, type Ref, refOf, taskOf, workerOf } from '../task-views.mts';
import { printable } from '../values.mts';

const USAGE = 'task <owner/repo#number> [--json]';

async function view(ref: Ref) {
  const [record, jobs] = await Promise.all([taskOf(ref), jobsNow()]);
  if (!record) throw new Error(`no task record of ${ref.repo}#${ref.n}`);
  return { ...record, workers: jobsOn(jobs, record.repo, { issue: record.issue, pr: record.pr ?? (ref.n === record.issue ? null : ref.n) }).map(workerOf) };
}

const money = (usd: number | null) => (usd === null ? '?' : `$${usd.toFixed(2)}`);

// The cost of each step, in the order first spent in; a job without known tokens leaves its own step's unknown.
function stepCosts(jobs: Awaited<ReturnType<typeof view>>['jobs']): [string, string][] {
  const steps = new Map<string, (number | null)[]>();
  for (const j of jobs) {
    for (const r of j.tokens ?? [{ step: j.step, cost_usd: null }]) steps.set(r.step, [...steps.get(r.step) ?? [], r.cost_usd]);
  }
  return [...steps].map(([step, parts]) => [step, money(sum(parts))]);
}

function print(t: Awaited<ReturnType<typeof view>>) {
  console.log(printable(`${t.repo}${t.issue === null ? '' : `#${t.issue}`}${t.pr === null ? '' : ` pr #${t.pr}`}: ${t.title ?? 'title not read'}`));
  console.log(`${t.outcome ?? 'open'}; score ${t.score ?? '-'}; cost ${money(t.cost_usd)}; follow-ups ${t.counts.followUps}, CI red/green ${t.counts.ciRed}/${t.counts.ciGreen}`);
  const phases = Object.entries(t.phases).flatMap(([name, spans]) => ([spans ?? []].flat() as { start: string; end: string | null; result?: string }[]).map((s) => [name, s.start, s.end ?? 'running', s.result ?? '']));
  console.log(`\n${table(['PHASE', 'START', 'END', ''], phases, 3)}`);
  if (t.jobs.length) {
    const rows = t.jobs.map((j) => [j.kind, j.agent ?? '-', j.model ?? '-', j.effort ?? '-', j.outcome ?? 'done', money(j.cost_usd), j.inventory ?? '-']);
    console.log(`\n${table(['JOB', 'AGENT', 'MODEL', 'EFFORT', 'OUTCOME', 'COST', 'INVENTORY'], rows, 2, t.jobs.map((j) => j.reason?.text ?? ''))}`);
    console.log(`\n${table(['STEP', 'COST'], stepCosts(t.jobs), 1)}`);
  }
  for (const w of t.workers) console.log(printable(`\nworker ${w.job}: ${w.kind}, ${w.status} for ${ago(w.started)}, ${w.agent ?? '-'} ${w.model ?? ''} ${w.effort ?? ''}`));
  if (t.scoreParts) console.log(`\n${table(['SCORE PART', 'POINTS', 'REASON'], (t.scoreParts as { name: string; points: number | null; maxPoints: number; reason: string | null }[]).map((p) => [p.name, p.points === null ? '-' : `${p.points}/${p.maxPoints}`, p.reason ?? '']), 2)}`);
}

export default command({
  help: { order: 362, text: `  task <owner/repo#n> [--json]     one task, by its issue or pull request: phases, jobs with model and cost, score and the workers on it now` },
  parse(args) {
    const [target, ...rest] = args;
    if (!target) throw new Usage(USAGE);
    return { name: 'task', ...refOf(target, USAGE), json: scan(rest, { json: {} }, USAGE).has('json') };
  },
  async run(c) {
    const t = await view(c);
    if (c.json) console.log(JSON.stringify(t, null, 2));
    else print(t);
  },
});
