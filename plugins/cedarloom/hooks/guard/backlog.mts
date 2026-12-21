// The category of cedarloom backlog apply --apply (watcher/backlog.mts applyPlan), or null: each approved action of its plan is judged as
// the issue call it makes. A session can write the plan and its approvals itself, so they are no owner's consent.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BODY, fill, LABEL, PLAN_UNREAD, READY, REMOVAL } from './categories.mts';
import { repositoryFolder } from './git-push.mts';
import { optionValues, ownerLabel, readyLabel, riskLabelIn } from './github.mts';

type Action = { approved?: unknown; kind?: unknown; reason?: unknown; body?: unknown; add?: string[]; remove?: string[] };

// args: the words after backlog apply; allow: whether actions.removals passes a removal or body edit.
export function backlogCategory(args: string[], allow: boolean): string | null {
  // A word the shell fills in may be --apply, other than the plan's path.
  if (!args.some((a, i) => a === '--apply' || (fill(a) && args[i - 1] !== '--plan' && !a.startsWith('--plan=')))) return null;
  let actions: Action[];
  try {
    const plan = JSON.parse(readFileSync(resolve(repositoryFolder([]), optionValues(args, '', 'plan').at(-1) ?? ''), 'utf8')) as { actions: Action[] };
    actions = plan.actions.filter((a) => a.approved === true);
  } catch {
    return PLAN_UNREAD;
  }
  const labels = actions.filter((a) => a.kind === 'labels');
  const added = labels.flatMap((a) => a.add ?? []);
  if (ownerLabel(added) || riskLabelIn(labels.flatMap((a) => a.remove ?? []))) return LABEL;
  if (!allow && actions.some((a) => a.kind === 'close' && a.reason !== 'completed')) return REMOVAL;
  if (!allow && actions.some((a) => a.kind === 'edit' && a.body !== undefined)) return BODY;
  return readyLabel(added) ? READY : null;
}
