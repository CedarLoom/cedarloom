// cedarloom task: one task record in full, with the workers on it now; with --events, what happened in it.
import { refOf } from '@cedarloom/watcher/queue';
import { entryArg, scan } from '../arguments.mts';
import { command } from '../command.mts';
import { eventsOf } from '../task-events.mts';
import { itemAt } from '../plugin.mts';
import { ago, table } from '../table.mts';
import { sum } from '../task-costs.mts';
import { jobsNow, jobsOn, taskOf, workerOf } from '../task-views.mts';
import { printable, same } from '../values.mts';

const USAGE = 'task <owner/repo#n|KEY-n> [--events] [--json]';

async function view(target: string) {
  const { home, n, repo } = await itemAt(target);
  const [record, jobs] = await Promise.all([taskOf({ repo, n, ...(same(home, repo) ? {} : { tracker: home }) }), jobsNow()]);
  if (!record) throw new Error(`no task record of ${target}`);
  return { ...record, workers: jobsOn(jobs, record.repo, { issue: record.issue, tracker: record.tracker, pr: record.pr ?? (n === record.issue ? null : n) }).map(workerOf) };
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
  const issue = t.issue === null ? t.repo : t.tracker === null ? `${t.repo}#${t.issue}` : `${refOf(t.tracker, t.issue, !t.tracker.includes('/'))} in ${t.repo}`;
  console.log(printable(`${issue}${t.pr === null ? '' : ` pr #${t.pr}`}: ${t.title ?? 'title not read'}`));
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

function printEvents({ events, goneBefore, goneFrom, unread }: ReturnType<typeof eventsOf>) {
  const cost = (usd: number | null | undefined) => (usd === undefined ? '' : usd === null ? '?' : `$${usd.toFixed(2)}`);
  console.log(table(['TIME', 'KIND', 'STEP', 'BY', 'COST', 'DETAIL'], events.map((e) => [e.at, e.kind, e.step ?? '-', e.by ?? '-', cost(e.cost_usd), e.detail]), 5));
  if (unread) console.log(`${unread} runs not read: events may be missing`);
  if (goneBefore) console.log(`details before ${goneBefore} may be deleted (daysKept, watch.logDays)`);
  if (goneFrom) console.log(`some details may be deleted from ${goneFrom} (daysKept, watch.logDays)`);
}

export default command({
  help: { order: 362, text: `  task <owner/repo#n|KEY-n> [--json]     one task, by its issue or pull request: phases, jobs with model and cost, score and the workers on it now
  task <owner/repo#n|KEY-n> --events [--json]  what happened in it, in time order: steps with cost, pushes, CI, reviews, refusals, questions, approvals and the merge` },
  parse(args) {
    const flags = scan(args, { json: {}, events: {} }, USAGE, { max: 1 });
    return { name: 'task', target: entryArg(flags.positionals[0], 'a task'), json: flags.has('json'), events: flags.has('events') };
  },
  async run(c) {
    const t = await view(c.target);
    if (c.events) {
      const found = eventsOf(t, t.workers);
      if (c.json) console.log(JSON.stringify(found, null, 2));
      else printEvents(found);
    } else if (c.json) console.log(JSON.stringify(t, null, 2));
    else print(t);
  },
});
