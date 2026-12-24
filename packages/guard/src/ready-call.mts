// The issues a call adds the ready label to, with the labels each has, for the decision on the ready label.
import type { ReadyTarget } from '@cedarloom/config/ready-label';
import { positionals, risksNamed } from '@cedarloom/config/guard-calls';
import { program } from '@cedarloom/config/guard-names';
import { backlogReadyRefs, backlogRisks } from './backlog.mts';
import { ghRequest, runGh } from './github.mts';
import { CLIENTS } from './http.mts';
import { cedarloomReadyRefs, ghReadyRefs, type ReadyRef, UNREAD_REF } from './ready.mts';

// The targets of a call that adds the ready label, as the judge read it (ready.mts); record: whether the guard records the pass,
// which cedarloom issue edit and split do themselves once their own checks pass (packages/providers/src/tracker/issue.mts checkReady).
export function readyCall(words: string[]): { refs: ReadyRef[]; record: boolean } {
  const [name = '', ...args] = words;
  if (program(name) === 'gh') return { refs: ghReadyRefs(args), record: true };
  if (program(name) === 'cedarloom') return { refs: args[0] === 'backlog' ? backlogReadyRefs(args.slice(2)) : cedarloomReadyRefs(args), record: args[0] !== 'issue' };
  return { refs: [UNREAD_REF], record: true };
}
// The risk labels a call adds, each with an issue it names beside it.
export const riskRefs = (words: string[]) =>
  program(words[0] ?? '') === 'cedarloom' && words[1] === 'backlog' ? backlogRisks(words.slice(3)) : risksNamed(words).flatMap((label) => readyCall(words).refs.map((ref) => ({ ...ref, label })));
// Whether a call may add a label to an issue that is there: a request that only reads names one and adds none.
export function relabels([name = '', ...args]: string[]): boolean {
  const run = program(name), writes = ({ method }: { method: string }) => method !== 'GET' && method !== 'HEAD';
  if (run === 'cedarloom') return args[0] === 'backlog' || (args[0] === 'issue' && args[1] === 'edit');
  if (run !== 'gh') return CLIENTS[run]?.(args).requests.some(writes) ?? false;
  return [false, true].some((values) => {
    const { words: [group, sub], rest } = positionals(args, values);
    if (group !== 'api') return group === 'issue' && sub === 'edit';
    const { method, fields, input } = ghRequest(rest);
    return writes({ method: method || (fields.length || input ? 'POST' : 'GET') });
  });
}
// The risk labels a command adds to issues, by <repo>#<n>; null where the guard cannot tell which issues.
export type Added = Map<string, string[]> | null;
// The refs as targets with the labels each issue has, read once with gh: a new issue has none, one gh cannot show has none read.
export function readyTargets(refs: ReadyRef[], added: Added): ReadyTarget[] {
  const seen = new Set<string>();
  return refs.filter((r) => !seen.has(JSON.stringify(r)) && seen.add(JSON.stringify(r))).map(({ repo, n, created, unread }) => {
    if (created) return { repo, n: null, labels: unread ? null : [], added: [] };
    if (n === null || repo === null || unread || added === null) return { repo, n, labels: null, added: [] };
    try {
      const issue = JSON.parse(runGh(['issue', 'view', n, '-R', repo, '--json', 'labels'])) as { labels: { name: string }[] };
      return { repo, n, labels: issue.labels.map((l) => l.name), added: added.get(`${repo}#${n}`) ?? [] };
    } catch {
      return { repo, n, labels: null, added: [] };
    }
  });
}
