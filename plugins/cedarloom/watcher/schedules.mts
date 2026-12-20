// The watcher's schedule helpers, with I/O only through the gh it is given: when the weekly analysis (runs.mts pollAnalyze) is due,
// the merges to the default branch since a head (a merges trigger counts them, trigger-runner.mts), the spacing of scheduled starts,
// and the plan issue a done builtin/maintain flow run files from its drafts (plan.mts).
import type { Run as Runner } from '../providers/repository/contract.mts';
import { checkItem, filePlan, publicProblem, type Item } from './plan.mts';

// The most drafts of one run's result the watcher files (fileRunPlan).
export const MAX_DRAFTS = 10;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const DAY = 86_400_000;
// The least time from a run's last start to the time it starts at again: its period less a day, so two starts lie at least that
// far apart whatever time a project config names. A start about a day late or more (in hours, so 23 across a daylight saving change)
// skips the next time instead of drifting from it.
const GAP = { weekly: 6 * DAY, biweekly: 13 * DAY, monthly: 27 * DAY };
const kindOf = (at: string) => (at.startsWith('2w ') ? 'biweekly' : /^\d/.test(at) ? 'monthly' : 'weekly');

// The latest time at or before now that falls on at ("Mon 04:00", "2w Tue 04:00" or "1st 04:00", the loader checked it): its
// weekday or day of the month and its time, in machine time.
export function slot(at: string, now: number): number {
  const [day = '', time = ''] = at.split(' ').slice(-2);
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  const s = new Date(now);
  if (kindOf(at) === 'monthly') {
    // Days 1 to 28 exist in every month.
    s.setDate(parseInt(day, 10));
    s.setHours(hours, minutes, 0, 0);
    if (s.getTime() > now) s.setMonth(s.getMonth() - 1);
    return s.getTime();
  }
  s.setDate(s.getDate() - ((s.getDay() - DAYS.indexOf(day) + 7) % 7));
  s.setHours(hours, minutes, 0, 0);
  if (s.getTime() > now) s.setDate(s.getDate() - 7);
  return s.getTime();
}

// The time schedules.json keeps for the analysis (kept): its last start while on. First seen on, its latest time, so it waits for its next
// time. While off, the last start, moved up to the latest time only, so switching a run off and on again adds no start and a run
// switched on after a pause waits for its next time. undefined: never seen on.
export function kept({ on, last, at, now }: { on: boolean; last: number | undefined; at: string; now: number }): number | undefined {
  if (last === undefined) return on ? slot(at, now) : undefined;
  return on ? last : Math.max(last, slot(at, now));
}

// Whether a switched-on run starts now: not started since its latest time (every 2 weeks: since the time a week before it), and
// that time at least its gap after the last start, so a run missed for weeks starts once. last: as kept gives it; undefined: never,
// and it waits.
export function due({ at, last, now }: { at: string; last: number | undefined; now: number }): boolean {
  if (last === undefined) return false;
  const kind = kindOf(at);
  const latest = slot(at, now);
  const s = new Date(latest);
  // setDate keeps the local time across a daylight saving change.
  if (kind === 'biweekly') s.setDate(s.getDate() - 7);
  return last < s.getTime() && latest - last >= GAP[kind];
}

// The merges since head: the commits of history (the default branch's, newest first) before head, an app's (bot) left out.
// shortcut: history holds the newest 100 commits, so a head older than those counts the others among them, and a count above that waits
// for a start by time; page through the history once a repository needs a count near 100.
export function mergesSince(history: { oid: string; bot: boolean }[], head: string | undefined): number {
  if (head === undefined) return 0;
  const end = history.findIndex((c) => c.oid === head);
  return history.slice(0, end < 0 ? undefined : end).filter((c) => !c.bot).length;
}

// Why a scheduled start waits behind the newest scheduled start of the machine's jobs (a run's or the analysis's), or null: one starts
// per poll (begun: when this poll began), and the next once spacing minutes passed since the newest.
export function spacingHold(jobs: { job: string; schedule?: string; started: string }[], { spacing, now, begun }: { spacing: number; now: number; begun: number }): string | null {
  const newest = jobs.filter((j) => j.schedule !== undefined).reduce<(typeof jobs)[number] | undefined>((a, j) => (a && Date.parse(a.started) >= Date.parse(j.started) ? a : j), undefined);
  if (!newest) return null;
  if (Date.parse(newest.started) >= begun) return `held: the ${newest.schedule} run ${newest.job} started this poll`;
  return now - Date.parse(newest.started) < spacing * 60_000 ? `held: the ${newest.schedule} run ${newest.job} started less than ${spacing} minutes ago (schedules.spacing)` : null;
}

// Files the first MAX_DRAFTS drafts of a done maintain run's result as one plan issue labelled fromMaintain in repo, or adds them to
// its open plan (filePlan). A draft that fails checkItem, names a local path or mentions a login (publicProblem) is not filed: dropped
// gives why.
export function fileRunPlan({ repo, drafts, gh, now }: { repo: string; drafts: unknown[]; gh: Runner; now: Date }) {
  const list: Item[] = [], dropped: string[] = [];
  for (const [i, draft] of drafts.entries()) {
    if (i >= MAX_DRAFTS) { dropped.push(`draft ${i + 1}: over the cap of ${MAX_DRAFTS} drafts`); continue; }
    try {
      const item = checkItem((typeof draft === 'object' && draft ? draft : {}) as Item, `draft ${i + 1}`);
      const unfit = publicProblem([item.key, item.title, item.why, item.impact, item.evidence, item.body].join('\n'), []);
      if (unfit) dropped.push(`draft ${i + 1}: ${unfit}`);
      else list.push(item);
    } catch (e) { dropped.push((e as Error).message); }
  }
  return { ...filePlan({ repo, kind: 'maintain', source: 'fromMaintain', list, gh, now, apply: true }), dropped };
}
