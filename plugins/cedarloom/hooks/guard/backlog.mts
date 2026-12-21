// The category of cedarloom backlog apply --apply (watcher/backlog.mts applyPlan), or null: each approved action of its plan is judged as
// the issue call it makes. A session can write the plan and its approvals itself, so they are no owner's consent.
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { BODY, fill, LABEL, PLAN_UNREAD, program, READY, REMOVAL, SPLIT } from './categories.mts';
import { repositoryFolder } from './git-push.mts';
import { optionValues, ownerLabel, readyLabel, riskLabelIn } from './github.mts';

type Action = { approved?: unknown; kind?: unknown; reason?: unknown; body?: unknown; add?: string[]; remove?: string[] };

// Whether the words after backlog apply may hold --apply: a word the shell fills in may be it, other than the plan's path in quotes.
const applies = (args: string[]) => args.some((a, i) => a === '--apply' || a.includes(SPLIT) || (fill(a) && args[i - 1] !== '--plan' && !a.startsWith('--plan=')));

// The first call that may apply another plan than the one the guard reads before the command runs, or undefined: one whose subcommand or
// an unquoted word the shell fills in, one beside a call that may write the plan or change the folder, or one with a relative path
// behind a runner's option, which may change the folder. calls: with the SPLIT marks; reads: whether a call only reads; writes: whether the
// command sends output to a file.
export function unreadPlan(command: string, calls: string[][], reads: (words: string[]) => boolean, writes: boolean): string[] | undefined {
  const backlog = calls.filter((words) => program(words[0] ?? '') === 'cedarloom' && words[1] === 'backlog' && (words[2] === 'apply' || fill(words[2] ?? '')));
  const applying = backlog.filter((words) => words[2] !== 'apply' || applies(words.slice(3)));
  if (!applying.length) return undefined;
  // The call itself, also as its runner's (npx @cedarloom/cli backlog apply ...).
  const same = (words: string[]) => backlog.some((b) => words.slice(1 - b.length).join('\n') === b.slice(1).join('\n'));
  const alone = !writes && calls.every((words) => same(words) || (reads(words) && program(words[0] ?? '') !== 'cd'));
  const moved = /\s-/.test(command.slice(0, command.indexOf('backlog')));
  return applying.find((words) => !alone || words[2] !== 'apply' || words.some((w) => w.includes(SPLIT)) || (moved && !isAbsolute(planOf(words))));
}
const planOf = (args: string[]) => optionValues(args, '', 'plan').at(-1) ?? '';

// args: the words after backlog apply; allow: whether actions.removals passes a removal or body edit.
export function backlogCategory(args: string[], allow: boolean): string | null {
  if (!applies(args)) return null;
  let actions: Action[];
  try {
    const plan = JSON.parse(readFileSync(resolve(repositoryFolder([]), planOf(args)), 'utf8')) as { actions: Action[] };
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
