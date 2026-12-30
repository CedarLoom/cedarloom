import type { AttentionThresholds } from './config.ts';
import type { HealthReport, SetupChecks } from './machine.ts';
import type { OwnerSteps, WatcherOverview, RunHistory } from './watcher-control.ts';
import type { TaskRows } from './measures.ts';
import type { AccountsReport } from './capacity.ts';
import type { KaizenAutoState } from './kaizen-runs.ts';
import { choiceEntry, entryState, GAVE_UP, lastSign, type Marks, stepRef, taskRef } from './attention-entries.ts';
import type { BenchRunList } from './bench-records.ts';
import { benchRegressionItems } from './bench-regression.ts';
import type { ChoiceMade } from './choices.ts';
import type { Code, Finding, Params } from './finding.ts';
import { failureReason } from './task-reason.ts';
import { shownPct, type UsageShows, usageMeters } from './usage.ts';
import { lastRestart, neverRan } from './watcher-runs.ts';

/** The reads Home rests on, each null until it answers or when it failed. */
export interface AttentionReads {
  overview: Pick<WatcherOverview, 'health' | 'pullRequests' | 'inProgress'> | null;
  setup: SetupChecks | null;
  health: HealthReport | null;
  tasks: TaskRows | null;
  steps: OwnerSteps | null;
  thresholds: AttentionThresholds | null;
  usage: AccountsReport | null;
  /** Whether a usage warning says the part used or the part left. */
  usageShows: UsageShows;
  runs: RunHistory | null;
  choices: readonly ChoiceMade[] | null;
  kaizen: Pick<KaizenAutoState, 'waits'> | null;
  bench: Pick<BenchRunList, 'regressions'> | null;
  /** The owner's seen and resolved marks. */
  marks: Marks;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const red = (code: Code, params: Params = {}): Finding => ({ code, severity: 'error', params });
const amber = (code: Code, params: Params = {}): Finding => ({ code, severity: 'warning', params });

/** Whether the watcher gave no sign of life, or without one ended no poll, within the stale-poll limit. */
export const watcherSilent = (
  health: Pick<WatcherOverview['health'], 'beat' | 'polled'>,
  staleMinutes: number,
  now: number,
): boolean => {
  const sign = lastSign(health);
  // Compared before rounding, so a sign seconds past the limit is stale.
  return sign !== null && now - Date.parse(sign) > staleMinutes * MINUTE;
};

const watcherItems = (
  { health }: NonNullable<AttentionReads['overview']>,
  thresholds: AttentionThresholds | null,
  runs: RunHistory | null,
  now: number,
): Finding[] => {
  // One that never ran is no problem; until the runs are read, none on record stands for that.
  if (!health.running) return neverRan(health.polled, runs?.runs ?? []) ? [] : [red('attention.watcher-stopped')];
  // The item names the age of the round that runs, else of the last poll, in whole minutes as its relative time.
  const since = health.began ?? health.polled;
  if (thresholds === null || since === null || !watcherSilent(health, thresholds.stalePollMinutes, now)) return [];
  const code = health.began === null ? 'attention.poll-stale' : 'attention.round-long';
  const minutes = Math.floor((now - Date.parse(since)) / MINUTE);
  return [red(code, { minutes, limit: thresholds.stalePollMinutes })];
};

const gaveUp = (tasks: TaskRows, { failedTaskHours }: AttentionThresholds, now: number): Finding[] =>
  tasks
    .filter(
      ({ outcome, end }) => GAVE_UP.has(outcome) && end !== null && now - Date.parse(end) <= failedTaskHours * HOUR,
    )
    .map((task) =>
      red('attention.task-gave-up', { task: taskRef(task), outcome: task.outcome, reason: failureReason(task) }),
    );

// Each running job whose agent put nothing out for `app.stuckMinutes`; while no watcher polls, its last output is an old reading.
const stuckItems = (
  overview: AttentionReads['overview'],
  thresholds: AttentionThresholds | null,
  now: number,
): Finding[] =>
  overview === null || thresholds === null || !overview.health.running
    ? []
    : overview.inProgress.flatMap(({ job, repo, numbers: [number], status, lastOutput }) => {
        if (status !== 'running' || lastOutput === null) return [];
        const minutes = Math.floor((now - Date.parse(lastOutput)) / MINUTE);
        const task = number === undefined ? repo : `${repo}#${String(number)}`;
        return minutes >= thresholds.stuckMinutes ? [red('attention.agent-stuck', { job, task, minutes })] : [];
      });

// The watcher check and owner step repeat the overview's stopped watcher, a needs-human step a pull request it flags, and
// the login check the login step.
const WATCHER = 'watcher';

const checkItems = (
  setup: SetupChecks,
  status: 'fail' | 'warn',
  stopped: boolean,
  steps: OwnerSteps | null,
): Finding[] =>
  setup.checks
    .filter((check) => check.status === status && !(stopped && check.id === WATCHER))
    .filter(({ id }) => !(id === 'login' && steps?.steps.some(({ kind }) => kind === id)))
    .map(({ id, text }) =>
      status === 'fail'
        ? red('attention.check-failed', { check: id, detail: text })
        : amber('attention.check-warned', { check: id, detail: text }),
    );

// The checks of cedarloom health with `status`, with when it last changed; the watcher checks repeat a stopped or silent watcher.
const WATCHER_CHECKS: ReadonlySet<string> = new Set(['watcher-alive', 'watcher-poll-age', 'watcher-poll-duration']);
const healthItems = (health: HealthReport | null, status: 'fail' | 'warn', repeated: boolean): Finding[] =>
  (health?.checks ?? [])
    .filter((check) => check.status === status && !(repeated && WATCHER_CHECKS.has(check.id)))
    .map(({ id, value, threshold, since }) =>
      (status === 'fail' ? red : amber)('attention.health', {
        check: id,
        value: String(value),
        threshold: String(threshold),
        since,
      }),
    );

// The pull requests that need the owner, then the owner steps that repeat none of them nor the stopped watcher.
const ownerItems = (overview: AttentionReads['overview'], steps: OwnerSteps | null, stopped: boolean): Finding[] => {
  const pulls = (overview?.pullRequests ?? []).flatMap(({ repo, number, needsOwner }) =>
    needsOwner === null ? [] : [{ pull: `${repo}#${String(number)}`, reason: needsOwner }],
  );
  const flagged = new Set(pulls.map(({ pull }) => pull.toLowerCase()));
  const repeated = ({ kind, target }: OwnerSteps['steps'][number]): boolean =>
    (stopped && kind === WATCHER) || (kind === 'needs-human' && flagged.has(target.toLowerCase()));
  return [
    ...pulls.map((params) => amber('attention.pull-needs-owner', params)),
    ...(steps?.steps ?? [])
      .filter((step) => !repeated(step))
      .map((step) => amber('attention.owner-step', { step: stepRef(step), reason: step.reason })),
  ];
};

const cappedItems = ({ inProgress }: NonNullable<AttentionReads['overview']>): Finding[] =>
  inProgress
    .filter(({ status }) => status === 'capped')
    .map(({ job, repo, numbers }) =>
      amber('attention.job-capped', { job, at: [repo, ...numbers.map((n) => `#${String(n)}`)].join(' ') }),
    );

/**
 * A usage warning in the words of `shows`, from the used percents it keeps beside the shown ones, so a warning held from
 * an earlier read follows the choice; any other item as it is.
 */
export const itemShowing = (item: Finding, shows: UsageShows): Finding => {
  if (item.code !== 'attention.usage-near') return item;
  const { used, usedLine } = item.params;
  const pct = shownPct(Number(used), shows);
  const line = shownPct(Number(usedLine), shows, 1);
  return { ...item, params: { ...item.params, pct, line, shows } };
};

// Each account's window within the near points of its usage line, or past it.
const usageItems = ({ usage, thresholds, usageShows: shows }: AttentionReads, now: number): Finding[] =>
  usage === null || thresholds === null
    ? []
    : usageMeters(usage, thresholds.usageNearPoints, now).flatMap(({ agent, account: number, group, windows }) =>
        windows
          .filter(({ near }) => near)
          .map(({ window, pct, line }) => {
            const account = group === null ? number : `${String(number)} (${group})`;
            const params = { agent, account, window, used: pct, usedLine: line, over: pct >= line };
            return itemShowing(amber('attention.usage-near', params), shows);
          }),
      );

// The watcher's restarts of the last 24 hours, with the cause of the end before the last one.
const restartItems = (runs: RunHistory | null, now: number): Finding[] => {
  const restart = runs === null ? null : lastRestart(runs, now);
  return restart === null ? [] : [amber('attention.watcher-restarted', restart)];
};

// The sign of life alone decides, so health's checks of the last poll say nothing beside it.
const saysWatcher = (overview: AttentionReads['overview'], watcher: Finding[]): boolean =>
  watcher.length > 0 || Boolean(overview?.health.beat);

// A job the watcher set aside past its wait limit, which cedarloom's list marks waited out: its work stays until the owner
// looks. Its row links its first issue or pull request, the one a worker's job has.
const setAsideItems = ({ inProgress }: NonNullable<AttentionReads['overview']>): Finding[] =>
  inProgress
    .filter(({ status }) => status === 'waited out')
    .map(({ job, repo, numbers: [number] }) =>
      amber('attention.job-set-aside', { job, task: number === undefined ? repo : `${repo}#${String(number)}` }),
    );

/** The defaults taken in place of asking the owner in the last day that are new, the critical ones or the others. */
export const newChoices = (
  { choices, marks }: Pick<AttentionReads, 'choices' | 'marks'>,
  now: number,
  critical: boolean,
): ChoiceMade[] =>
  (choices ?? []).filter(
    (choice) =>
      now - Date.parse(choice.at) <= DAY &&
      (choice.risk === 'critical') === critical &&
      entryState(choiceEntry(choice), marks) === 'new',
  );

// The new defaults of the last day: a red row counts the critical ones, an amber row the others.
const choiceItems = (reads: Pick<AttentionReads, 'choices' | 'marks'>, now: number, critical: boolean): Finding[] => {
  const count = newChoices(reads, now, critical).length;
  if (count === 0) return [];
  return critical ? [red('attention.choices-critical', { count })] : [amber('attention.choices-made', { count })];
};

// What waits while Kaizen does nothing by itself, with the start of the UTC week as its event: a marked entry is new again next Monday.
const kaizenItems = (kaizen: AttentionReads['kaizen'], now: number): Finding[] => {
  const waits = kaizen?.waits;
  if (!waits || waits.score + waits.causes === 0) return [];
  const day = new Date(now);
  const monday = day.getUTCDate() - ((day.getUTCDay() + 6) % 7);
  const week = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), monday)).toISOString();
  return [amber('attention.kaizen-waits', { ...waits, week })];
};

// The watcher's item, whether it stopped, whether health's watcher checks repeat one of the two, and whether the owner step
// does: that of a watcher that never ran repeats no item.
const watcherPart = ({ overview, thresholds, runs }: AttentionReads, now: number) => {
  const stopped = overview !== null && !overview.health.running;
  const items = overview === null ? [] : watcherItems(overview, thresholds, runs, now);
  return {
    items,
    stopped,
    // Also one that never ran, which has no item.
    aboutWatcher: stopped || saysWatcher(overview, items),
    // Until the overview answers, the watcher's step waits: it goes again where the overview says the same.
    stepRepeats: overview === null || (stopped && items.length > 0),
  };
};

/**
 * The attention list from the reads that answered, red before amber: the watcher stopped or without a sign of life
 * within the threshold, tasks that gave up within the threshold, stuck agents, failed checks and health checks, critical defaults taken for the owner in the last
 * day; then pull requests that need the owner, owner steps, checks with a warning, health checks with a warning, capped jobs, set-aside jobs, accounts
 * near their usage lines, the watcher's restarts of the last 24 hours, the other defaults of the last day, what waits for Kaizen while it does nothing by itself and the bench's regressions. `now` in
 * milliseconds.
 */
export const attentionItems = (reads: AttentionReads, now: number): Finding[] => {
  const { overview, setup, health, tasks, steps, thresholds, runs } = reads;
  const { items: watcher, stopped, aboutWatcher, stepRepeats } = watcherPart(reads, now);
  return [
    ...watcher,
    ...(tasks === null || thresholds === null ? [] : gaveUp(tasks, thresholds, now)),
    ...stuckItems(overview, thresholds, now),
    ...(setup === null ? [] : checkItems(setup, 'fail', stopped, steps)),
    ...healthItems(health, 'fail', aboutWatcher),
    ...choiceItems(reads, now, true),
    ...ownerItems(overview, steps, stepRepeats),
    ...(setup === null ? [] : checkItems(setup, 'warn', stopped, steps)),
    ...healthItems(health, 'warn', aboutWatcher),
    ...(overview === null ? [] : cappedItems(overview)),
    ...(overview === null ? [] : setAsideItems(overview)),
    ...usageItems(reads, now),
    ...restartItems(runs, now),
    ...choiceItems(reads, now, false),
    ...kaizenItems(reads.kaizen, now),
    ...benchRegressionItems(reads.bench),
  ];
};
