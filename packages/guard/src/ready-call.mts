// The issues a call adds the ready label to, with the labels and text each has, for the decision on the ready label.
import type { ReadyTarget } from '@cedarloom/config/ready-label';
import { program } from '@cedarloom/config/guard-names';
import { backlogReadyRefs } from './backlog.mts';
import { runGh } from './github.mts';
import { cedarloomReadyRefs, ghReadyRefs, type ReadyRef, UNREAD_REF } from './ready.mts';

// The targets of a call that adds the ready label, as the judge read it (ready.mts); record: whether the guard records the pass,
// which cedarloom issue edit and split do themselves once their own checks pass (packages/providers/src/tracker/issue.mts checkReady).
export function readyCall(words: string[]): { refs: ReadyRef[]; record: boolean } {
  const [name = '', ...args] = words;
  if (program(name) === 'gh') return { refs: ghReadyRefs(args), record: true };
  if (program(name) === 'cedarloom') return { refs: args[0] === 'backlog' ? backlogReadyRefs(args.slice(2)) : cedarloomReadyRefs(args), record: args[0] !== 'issue' };
  return { refs: [UNREAD_REF], record: true };
}
// The refs as targets with the labels each issue has, read once with gh: a new issue has none, one gh cannot show has none read.
export function readyTargets(refs: ReadyRef[]): ReadyTarget[] {
  const seen = new Set<string>();
  return refs.filter((r) => !seen.has(JSON.stringify(r)) && seen.add(JSON.stringify(r))).map(({ repo, n, created, unread }) => {
    if (created) return { repo, n: null, labels: unread ? null : [], body: '' };
    if (n === null || repo === null || unread) return { repo, n, labels: null, body: '' };
    try {
      const issue = JSON.parse(runGh(['issue', 'view', n, '-R', repo, '--json', 'labels,body'])) as { labels: { name: string }[]; body: string };
      return { repo, n, labels: issue.labels.map((l) => l.name), body: issue.body };
    } catch {
      return { repo, n, labels: null, body: '' };
    }
  });
}
