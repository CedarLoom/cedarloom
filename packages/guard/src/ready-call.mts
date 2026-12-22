// The issues a call adds the ready label to, with the labels and text each has, for the decision on the ready label.
import type { ReadyTarget } from '@cedarloom/config/ready-label';
import { criticalLabel, readyLabel } from '@cedarloom/config/guard-calls';
import { program } from '@cedarloom/config/guard-names';
import { backlogLabelRefs } from './backlog.mts';
import { runGh } from './github.mts';
import { cedarloomReadyRefs, ghReadyRefs, type ReadyRef, UNREAD_REF } from './ready.mts';

// The targets of a call that adds the ready label, as the judge read it (ready.mts); record: whether the guard records the pass,
// which cedarloom issue edit and split do themselves once their own checks pass (packages/providers/src/tracker/issue.mts checkReady).
export function readyCall(words: string[]): { refs: ReadyRef[]; record: boolean } {
  const [name = '', ...args] = words;
  if (program(name) === 'gh') return { refs: ghReadyRefs(args), record: true };
  if (program(name) === 'cedarloom') return { refs: args[0] === 'backlog' ? backlogLabelRefs(args.slice(2), readyLabel) : cedarloomReadyRefs(args), record: args[0] !== 'issue' };
  return { refs: [UNREAD_REF], record: true };
}
// The issues a call names beside the critical risk label, the one risk label a session may add.
export const criticalRefs = (words: string[]) =>
  program(words[0] ?? '') === 'cedarloom' && words[1] === 'backlog' ? backlogLabelRefs(words.slice(3), criticalLabel) : criticalLabel(words) ? readyCall(words).refs : [];
// The texts a command gives issues, by <repo>#<n>, a null for one the guard cannot read; null where it cannot tell which issues.
export type Sent = Map<string, (string | null)[]> | null;
// The refs as targets with the labels each issue has, read once with gh: a new issue has none, one gh cannot show has none read.
export function readyTargets(refs: ReadyRef[], sent: Sent): ReadyTarget[] {
  const seen = new Set<string>();
  return refs.filter((r) => !seen.has(JSON.stringify(r)) && seen.add(JSON.stringify(r))).map(({ repo, n, created, unread }) => {
    if (created) return { repo, n: null, labels: unread ? null : [], bodies: [''] };
    if (n === null || repo === null || unread || sent === null) return { repo, n, labels: null, bodies: [''] };
    try {
      const issue = JSON.parse(runGh(['issue', 'view', n, '-R', repo, '--json', 'labels,body'])) as { labels: { name: string }[]; body: string };
      return { repo, n, labels: issue.labels.map((l) => l.name), bodies: [issue.body, ...(sent.get(`${repo}#${n}`) ?? [])] };
    } catch {
      return { repo, n, labels: null, bodies: [''] };
    }
  });
}
