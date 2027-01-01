// What happened in one task, in time order, from the records that hold it: its task record (jobs, CI rounds, review findings, merge), the
// journals of its flow runs (steps, pushes, verdicts, questions, approvals), the guard's action log (refusals, a worker's pushes) and
// jobs.json (a question still open). No model call.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JournalEvent } from '@cedarloom/flow/journal';
import { outputOf } from './forward.mts';
import { pluginScript, resolved, stateFolder } from './plugin.mts';
import type { taskOf, Worker } from './task-views.mts';
import { readJson, same } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

const EVENT_KINDS = ['step', 'push', 'ci', 'review', 'refusal', 'question', 'answer', 'approval', 'merge'] as const;
// by: null where no record names who; step: the flow step or kind of job it belongs to, null for none. end and cost_usd: of a step alone.
export type TaskEvent = { at: string; kind: (typeof EVENT_KINDS)[number]; step: string | null; by: string | null; detail: string; end?: string | null; cost_usd?: number | null };
type Found = NonNullable<Awaited<ReturnType<typeof taskOf>>>;
type ActionLine = { at: string; kind: string; refused: boolean; rule?: string; task?: string; run?: string; step?: string; agent?: string };

const DAY = 86_400_000;
const iso = (at: string) => new Date(at).toISOString();
const line = (text: string) => text.split('\n', 1)[0]!.slice(0, 200);
const who = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ') || null;
// The step kinds the watcher runs itself, without a worker.
const NO_WORKER = ['script', 'gate', 'end', 'parallel'];

// The journal events of the task's runs: those of its issue or pull request that started in its span.
function runsOf(t: Found): { runs: { id: string; events: JournalEvent[] }[]; unread: number } {
  const script = pluginScript('packages/watcher/src/run-show.mts');
  type Listed = { runId: string; repo: string | null; tracker: string | null; issue: number | null; pr: number | null; startedAt: string };
  const { runs, unreadable } = JSON.parse(outputOf(script, ['list', '--since', t.start, '--json'], 'the watcher\'s runs failed')) as { runs: Listed[]; unreadable: unknown[] };
  let unread = unreadable.length;
  // list --since holds the runs open or ended since the task started; a run may start before the task's claim.
  const read = runs.filter((r) => r.repo !== null && same(r.repo, t.repo) && ((t.issue !== null && r.tracker === t.tracker && r.issue === t.issue) || (t.pr !== null && r.pr === t.pr))
    && (t.end === null || Date.parse(r.startedAt) <= Date.parse(t.end))).flatMap(({ runId }) => {
    try { return [{ id: runId, events: (JSON.parse(outputOf(script, ['show', runId, '--json'], `run ${runId} not read`)) as { events: JournalEvent[] }).events }]; }
    catch (e) { console.error(`task: ${(e as Error).message.trim()}`); unread++; return []; }
  });
  return { runs: read, unread };
}

function journalEvents(events: JournalEvent[]): TaskEvent[] {
  const out: TaskEvent[] = [];
  const open = new Map<string, TaskEvent>();
  for (const e of events) {
    const at = iso(e.at);
    if (e.event === 'step.started' || e.event === 'step.ended') {
      const key = JSON.stringify([e.step, e.branchPath, e.target]);
      let step = open.get(key);
      if (e.event === 'step.started' || !step) {
        const kind = e.event === 'step.started' ? e.kind : null;
        step = { at, kind: 'step', step: e.step, by: e.event === 'step.started' ? who(e.agent, e.model) ?? (NO_WORKER.includes(kind!) ? 'watcher' : null) : null, detail: 'running', end: null, cost_usd: null };
        open.set(key, step);
        out.push(step);
      }
      if (e.event === 'step.ended') {
        Object.assign(step, { end: at, detail: e.reason ? `${e.outcome}: ${line(e.reason)}` : e.outcome });
        open.delete(key);
      }
    } else if (e.event === 'pr.pushed') out.push({ at, kind: 'push', step: null, by: 'watcher', detail: e.headSha.slice(0, 7) });
    else if (e.event === 'verdict.recorded') out.push({ at, kind: 'review', step: e.step, by: e.reviewer, detail: e.verdict });
    else if (e.event === 'question.asked') out.push({ at, kind: 'question', step: e.step ?? null, by: 'watcher', detail: line(e.prompt) });
    else if (e.event === 'question.answered') out.push({ at, kind: 'answer', step: null, by: e.actor ?? 'owner', detail: line(e.answer) });
    else if (e.event === 'gate.resolved') out.push({ at, kind: 'approval', step: null, by: e.actor, detail: e.reason ? `${e.decision}: ${line(e.reason)}` : e.decision });
  }
  return out;
}

// Adds each job of the record to the journal's step it ran, with its cost, else as a step of its own; and its waits for the owner.
function addJobs(t: Found, events: TaskEvent[]) {
  const steps = events.filter((e) => e.kind === 'step');
  const costed = new Set<TaskEvent>();
  const asked = new Set<string>();
  for (const j of t.jobs) {
    const by = who(j.agent, j.model);
    const step = steps.findLast((e) => e.step === j.step && e.at <= j.end && (e.end == null || e.end >= j.start));
    if (!step) events.push({ at: j.start, kind: 'step', step: j.step, by, detail: j.outcome ?? 'done', end: j.end, cost_usd: j.cost_usd });
    else {
      step.by = by ?? step.by;
      step.cost_usd = !costed.has(step) ? j.cost_usd : step.cost_usd == null || j.cost_usd === null ? null : step.cost_usd + j.cost_usd;
      costed.add(step);
    }
    // A run that continues another counts its waits again.
    for (const w of j.ownerWaits) {
      if (asked.has(w.from)) continue;
      asked.add(w.from);
      events.push({ at: w.from, kind: 'question', step: j.step, by, detail: '' });
      // A wait that lasts to the job's end got no answer in it.
      if (w.to < j.end) events.push({ at: w.to, kind: 'answer', step: j.step, by: 'owner', detail: '' });
    }
  }
}

// The workers on the task now, which no record holds yet, and the question one of them waits with.
function addWorkers(workers: Worker[], events: TaskEvent[]) {
  const jobs = readJson(join(stateFolder(), 'jobs.json'));
  // A flow run's journal already holds its running step.
  const running = events.some((e) => e.kind === 'step' && e.end === null);
  for (const w of workers) {
    if (!running) events.push({ at: iso(w.started), kind: 'step', step: w.kind, by: who(w.agent, w.model), detail: w.status, end: null, cost_usd: null });
    const job = (Array.isArray(jobs) ? jobs : []).find((j): j is { asked?: boolean; waited?: { cause: string; from: string }[] } => isObject(j) && j['job'] === w.job);
    const since = job?.asked ? job.waited?.findLast((x) => x.cause === 'owner')?.from : undefined;
    if (since) events.push({ at: iso(since), kind: 'question', step: null, by: who(w.agent, w.model), detail: '' });
  }
}

// The guard's refusals of the task's calls, and the pushes its workers made.
function actionEvents(t: Found, runs: Set<string>): TaskEvent[] {
  const names = new Set([t.issue === null ? '' : `${t.tracker ?? t.repo}#${t.issue}`, t.pr === null ? '' : `${t.repo}#${t.pr}`].filter(Boolean).map((n) => n.toLowerCase()));
  let files: string[];
  try { files = readdirSync(stateFolder()); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; return []; }
  const found = new Map<string, TaskEvent>();
  for (const file of files) {
    const day = /^actions-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(file)?.[1];
    if (!day || day < t.start.slice(0, 10)) continue;
    for (const text of readFileSync(join(stateFolder(), file), 'utf8').split('\n')) {
      let l: Partial<ActionLine> | null;
      try { l = JSON.parse(text) as Partial<ActionLine> | null; } catch { continue; }
      if (typeof l?.at !== 'string' || typeof l.kind !== 'string') continue;
      const push = !l.refused && l.kind.startsWith('git push');
      const own = (l.run !== undefined && runs.has(l.run)) || (l.task !== undefined && names.has(l.task.toLowerCase()) && l.at >= t.start);
      if (!own || !(push || l.refused)) continue;
      const detail = l.refused && l.rule ? `${l.rule}: ${l.kind}` : l.kind;
      // A refused command leaves a line per call, all of one time.
      found.set(`${l.at} ${detail}`, { at: l.at, kind: push ? 'push' : 'refusal', step: l.step ?? null, by: l.agent ?? null, detail });
    }
  }
  return [...found.values()];
}

// The task's events in time order. The watcher deletes run journals daysKept after a run ends and its other records past watch.logDays,
// some later (an open pull request, a worktree left). goneBefore: details older than this may be deleted, null for a task that began
// since; goneFrom: from when some of a finished task's may be, null for an open one.
// shortcut: daysKept as resolved here, not per task repository; resolve it there if repositories set it differently.
export function eventsOf(t: Found, workers: Worker[], now = Date.now()) {
  const { runs, unread } = runsOf(t);
  const events = runs.flatMap((r) => journalEvents(r.events));
  addJobs(t, events);
  addWorkers(workers, events);
  events.push(...actionEvents(t, new Set(runs.map((r) => r.id))));
  for (const c of t.phases.ci) events.push({ at: c.end, kind: 'ci', step: null, by: 'CI', detail: c.result });
  // The pull request's comments with findings and its first push, where no journal or log line tells of them.
  if (!events.some((e) => e.kind === 'review')) for (const r of t.phases.review) events.push({ at: r.end, kind: 'review', step: null, by: null, detail: `${r.findings.blocking}/${r.findings.important}/${r.findings.minor}` });
  if (!events.some((e) => e.kind === 'push') && t.phases.push) events.push({ at: t.phases.push.start, kind: 'push', step: null, by: null, detail: '' });
  if (t.outcome === 'merged' && t.phases.merge?.end) events.push({ at: t.phases.merge.end, kind: 'merge', step: null, by: null, detail: '' });
  const config = resolved();
  const kept = Math.min(config.daysKept, config.watch.logDays) * DAY;
  return {
    repo: t.repo, issue: t.issue, pr: t.pr,
    goneBefore: Date.parse(t.start) < now - kept ? new Date(now - kept).toISOString() : null,
    goneFrom: t.end === null ? null : new Date(Date.parse(t.end) + kept).toISOString(),
    unread,
    events: events.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at)),
  };
}
