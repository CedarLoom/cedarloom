// The issues a call that adds the ready label names (docs/plugins/github.md#the-ready-label), for the guard to decide each at its class
// (packages/config/src/ready-label.mts). A repository the call does not show as one plain owner/name, and an issue it does not show as one plain
// number or issue URL, are unread: the guard counts them as critical and as no repository, whatever else the call says.
import { filledLabel, optionValues, positionals } from '@cedarloom/config/guard-calls';
import { addsUnread, ghRequest, operandsOf, pathParts } from './github.mts';

// repo, n: the repository and issue number, null where unread; created: a new issue; unread: the labels the issue has or gets cannot be
// read (a label rename, a number or flag the guard does not know, a label the shell or a file fills in, which may name a risk class).
export type ReadyRef = { repo: string | null; n: string | null; created: boolean; unread: boolean };
export const UNREAD_REF: ReadyRef = { repo: null, n: null, created: false, unread: true };

const REPO = /^[\w.-]+\/[\w.-]+$/;
const plainRepo = (values: string[]) => (values.length === 1 && REPO.test(values[0]!) ? values[0]!.toLowerCase() : null);

// gh issue's options by command, from gh 2.106.1; one that is not listed leaves the issue unread.
const EDIT = { values: ['-R', '--repo', '-b', '--body', '-F', '--body-file', '-m', '--milestone', '-t', '--title', '--add-label', '--remove-label', '--add-assignee', '--remove-assignee', '--add-project', '--remove-project'], bools: ['--remove-milestone'] };
// The issue of a gh issue edit word: a number, #number or an issue URL of gh's host, as gh reads one; any other word is unread.
function issueWord(word: string, repo: string | null): ReadyRef {
  const [, n] = /^#?([1-9]\d*)$/.exec(word) ?? [];
  if (n) return { repo, n, created: false, unread: false };
  const [, host, at, number] = /^https:\/\/([^/]+)\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/.exec(word) ?? [];
  // The labels are read from gh's host (readyTargets), so a URL of another host is unread.
  const gh = (process.env['GH_HOST'] || 'github.com').toLowerCase();
  return host && at && number && host.toLowerCase() === gh ? { repo: at.toLowerCase(), n: number, created: false, unread: false } : { repo, n: null, created: false, unread: true };
}

// The targets of one gh call (its words after gh), read as the judge read it: each reading of the words that finds an issue edit or
// create, a label rename or an API write gives its own.
export function ghReadyRefs(args: string[]): ReadyRef[] {
  const found = [false, true].flatMap((values): ReadyRef[] => {
    const { words: [group, sub], rest } = positionals(args, values);
    const repo = plainRepo(optionValues(rest, 'R', 'repo'));
    if (group === 'label') return [{ repo, n: null, created: false, unread: true }];
    if (group === 'issue' && sub === 'create') return [{ repo, n: null, created: true, unread: addsUnread(sub, rest) }];
    if (group === 'issue' && sub === 'edit') {
      const [first, ...issues] = operandsOf(rest, EDIT.values, EDIT.bools) ?? [];
      return first === sub && issues.length ? issues.map((w) => issueWord(w, repo)).map((ref) => ({ ...ref, unread: ref.unread || addsUnread(sub, rest) })) : [{ repo, n: null, created: false, unread: true }];
    }
    if (group !== 'api') return [];
    const { endpoint, input, labelsUnread = input } = ghRequest(rest);
    const parts = pathParts(endpoint);
    const at = parts[0] === 'repos' && REPO.test(`${parts[1]}/${parts[2]}`) ? `${parts[1]}/${parts[2]}` : null;
    if (parts[3] !== 'issues') return [{ repo: at, n: null, created: false, unread: true }];
    const n = /^[1-9]\d*$/.test(parts[4] ?? '') ? parts[4]! : null;
    return [{ repo: at, n, created: parts.length === 4, unread: labelsUnread || (parts.length === 4 ? input : n === null) }];
  });
  return found.length ? found : [UNREAD_REF];
}

const HASH = /^([\w.-]+(?:\/[\w.-]+)+)#([1-9]\d*)$/;
export const issueRef = (word: string | undefined): ReadyRef => {
  const [, repo, n] = HASH.exec(word ?? '') ?? [];
  return repo && n ? { repo: repo.toLowerCase(), n, created: false, unread: false } : UNREAD_REF;
};
// The targets of one cedarloom call: ready <ref>, queue add <ref> [<position>], issue edit <ref> --add-label, and issue split <ref> <file>... --label, whose new
// issues belong to the parent's repository.
export function cedarloomReadyRefs(args: string[]): ReadyRef[] {
  const [group, sub] = args;
  if (group === 'ready') return [issueRef(operandsOf(args.slice(1), [], [])?.[0])];
  if (group === 'queue') return [sub === 'add' ? issueRef(operandsOf(args.slice(2), [], [])?.[0]) : UNREAD_REF];
  if (group === 'issue' && sub === 'edit') {
    const operands = operandsOf(args.slice(2), ['--title', '--body', '--body-file', '--add-label', '--remove-label', '--milestone'], ['--clear-milestone', '--json']);
    return [operands?.length === 1 && !optionValues(args.slice(2), '', 'add-label').some(filledLabel) ? issueRef(operands[0]) : UNREAD_REF];
  }
  if (group === 'issue' && sub === 'split') {
    const parent = issueRef(operandsOf(args.slice(2), ['--label'], ['--chain', '--block-parent', '--json'])?.[0]);
    return [{ repo: parent.repo, n: null, created: true, unread: optionValues(args.slice(2), '', 'label').some(filledLabel) }];
  }
  return [UNREAD_REF];
}
