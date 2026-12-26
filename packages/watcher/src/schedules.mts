// The watcher's helpers of its own runs, with I/O only through the gh it is given: the merges to the default branch since a head and
// whether issues changed (the triggers count them, trigger-runner.mts), and the plan issue a flow run files from its drafts
// (plan.mts).
import type { Labels } from '@cedarloom/config/config';
import type { Run as Runner } from '@cedarloom/contracts/tracker';
import { checkItem, filePlan, publicProblem, type Item } from './plan.mts';
import { isOwnAuthor } from './records/pull-request.mts';
import { PLAN_TITLE } from './watch.mts';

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

// The items a backlog trigger's change read takes: the newest issues and pull requests changed since a time.
export const CHANGE_PAGE = 10;
// Whether the items of a change read hold a change: any but the watcher's (self's) or its configured GitHub App bot's (appBot) own
// backlog and maintain plan issues (plan.mts: titled PLAN_TITLE and labelled fromBacklog or fromMaintain, by labels), which the runs file
// and the owner ticks, closes, edits or relabels. An item without its author's login (a deleted account) is another author's. A full
// page counts as a change, as more may follow.
export function issueChange(items: { title: string; user: { login: string | null } | null; labels: string[] }[], self: string, labels: Labels, appBot?: string | null): boolean {
  const own = [labels.fromBacklog, labels.fromMaintain].map((l) => l.toLowerCase());
  return items.length >= CHANGE_PAGE || items.some((i) => !isOwnAuthor(i.user?.login, self, appBot) || !(i.title.startsWith(PLAN_TITLE) && i.labels.some((l) => own.includes(l.toLowerCase()))));
}

// The item that stands for the security findings of flow run run, by their number alone, as a plan is as public as its repository.
const securityItem = (count: number, run: string): Item => ({
  key: `security:${run}`, title: `${count} security ${count === 1 ? 'finding' : 'findings'}, kept out of this plan`, removal: false,
  why: 'A plan is as public as its repository, so it names security findings by their number alone.',
  impact: 'They stay open until you read them.',
  evidence: `\`cedarloom run show ${run} --json\` on the watcher's machine names the run's \`drafts\` artifact, which holds them.`,
  body: `Read the security findings of flow run ${run} on the watcher's machine, and fix them without naming them in public: \`cedarloom run show ${run} --json\` gives the id of the run's \`drafts\` artifact, and \`cedarloom run artifact ${run} <id>\` prints it.`,
});
// Files the first MAX_DRAFTS drafts of the result of run, a run of the flow template flow, as one plan issue in repo, or adds them to its
// kind's open plan (filePlan): a builtin/backlog run's is labelled fromBacklog, a builtin/maintain run's and another flow's, whose id is its kind, fromMaintain. A draft with security, the number of findings it holds (true for one), is filed as that number alone
// (securityItem). A draft that fails checkItem, names a local path or mentions a login (publicProblem) is not filed: dropped gives why.
export function fileRunPlan({ repo, flow, run, drafts, gh, now }: { repo: string; flow: string; run: string; drafts: unknown[]; gh: Runner; now: Date }) {
  const list: Item[] = [], dropped: string[] = [];
  let security = 0;
  for (const [i, draft] of drafts.entries()) {
    if (i >= MAX_DRAFTS) { dropped.push(`draft ${i + 1}: over the cap of ${MAX_DRAFTS} drafts`); continue; }
    const held = (draft as { security?: unknown } | null)?.security;
    if (held) { security += Number.isSafeInteger(held) && (held as number) > 0 ? held as number : 1; continue; }
    try {
      const item = checkItem((typeof draft === 'object' && draft ? draft : {}) as Item, `draft ${i + 1}`);
      const unfit = publicProblem([item.key, item.title, item.why, item.impact, item.evidence, item.body].join('\n'), []);
      if (unfit) dropped.push(`draft ${i + 1}: ${unfit}`);
      else list.push(item);
    } catch (e) { dropped.push((e as Error).message); }
  }
  if (security) list.push(securityItem(security, run));
  const kind = flow === 'builtin/maintain' ? 'maintain' : flow === 'builtin/backlog' ? 'backlog' : flow;
  return { ...filePlan({ repo, kind, source: flow === 'builtin/backlog' ? 'fromBacklog' : 'fromMaintain', list, gh, now, apply: true }), dropped };
}
