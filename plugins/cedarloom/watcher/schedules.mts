// The watcher's helpers of its own runs, with I/O only through the gh it is given: the merges to the default branch since a head (a
// merges trigger counts them, trigger-runner.mts), the spacing of the analysis's starts, and the plan issue a done builtin/maintain flow
// run files from its drafts (plan.mts).
import type { Run as Runner } from '../providers/repository/contract.mts';
import { checkItem, filePlan, publicProblem, type Item } from './plan.mts';

// The most drafts of one run's result the watcher files (fileRunPlan).
export const MAX_DRAFTS = 10;
// The merges since head: the commits of history (the default branch's, newest first) before head, an app's (bot) left out. history
// holds the newest 100 commits, so a head older than those counts the others among them; a merges trigger counts such a head as enough
// (trigger-runner.mts mergesDue).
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
  return now - Date.parse(newest.started) < spacing * 60_000 ? `held: the ${newest.schedule} run ${newest.job} started less than ${spacing} minutes ago` : null;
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
