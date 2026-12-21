// The issues a call that adds the ready label names (docs/plugins/github.md#the-ready-label), for the guard to decide each at its class
// (core/ready-label.mts). A repository the call does not show as one plain owner/name, and an issue it does not show as one plain
// number or issue URL, are unread: the guard counts them as critical and as no repository, whatever else the call says.
import { optionValues, ghRequest, pathParts, positionals } from './github.mts';

// repo, n: the repository and issue number, null where unread; created: a new issue; unread: the labels the issue has cannot be read
// (a label rename, a number or flag the guard does not know).
export type ReadyRef = { repo: string | null; n: string | null; created: boolean; unread: boolean };
export const UNREAD_REF: ReadyRef = { repo: null, n: null, created: false, unread: true };

const REPO = /^[\w.-]+\/[\w.-]+$/;
const plainRepo = (values: string[]) => (values.length === 1 && REPO.test(values[0]!) ? values[0]!.toLowerCase() : null);

// The words of args that are no option and no option's value, or null where an option is none of values (which take a value) or bools:
// the guard cannot tell what it takes. A short option's value may be attached (-bx), a long one's after = .
function operandsOf(args: string[], values: string[], bools: string[]): string[] | null {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') return [...out, ...args.slice(i + 1)];
    if (!a.startsWith('-') || a === '-') { out.push(a); continue; }
    const name = a.startsWith('--') ? a.split('=', 1)[0]! : a.slice(0, 2);
    if (values.includes(name)) { if (a === name) i++; continue; }
    if (!bools.includes(name) || a !== name) return null;
  }
  return out;
}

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
    if (group === 'issue' && sub === 'create') return [{ repo, n: null, created: true, unread: false }];
    if (group === 'issue' && sub === 'edit') {
      const [first, ...issues] = operandsOf(rest, EDIT.values, EDIT.bools) ?? [];
      return first === sub && issues.length ? issues.map((w) => issueWord(w, repo)) : [{ repo, n: null, created: false, unread: true }];
    }
    if (group !== 'api') return [];
    const { endpoint, input } = ghRequest(rest);
    const parts = pathParts(endpoint);
    const at = parts[0] === 'repos' && REPO.test(`${parts[1]}/${parts[2]}`) ? `${parts[1]}/${parts[2]}` : null;
    if (parts[3] !== 'issues') return [{ repo: at, n: null, created: false, unread: true }];
    const n = /^[1-9]\d*$/.test(parts[4] ?? '') ? parts[4]! : null;
    return [{ repo: at, n, created: parts.length === 4, unread: parts.length === 4 ? input : n === null }];
  });
  return found.length ? found : [UNREAD_REF];
}

const HASH = /^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/;
const issueRef = (word: string | undefined): ReadyRef => {
  const [, repo, n] = HASH.exec(word ?? '') ?? [];
  return repo && n ? { repo: repo.toLowerCase(), n, created: false, unread: false } : UNREAD_REF;
};
// The targets of one cedarloom call: ready <ref>, issue edit <ref> --add-label, and issue split <ref> <file>... --label, whose new
// issues belong to the parent's repository.
export function cedarloomReadyRefs(args: string[]): ReadyRef[] {
  const [group, sub] = args;
  if (group === 'ready') return [issueRef(operandsOf(args.slice(1), [], [])?.[0])];
  if (group === 'issue' && sub === 'edit') {
    const operands = operandsOf(args.slice(2), ['--title', '--body', '--body-file', '--add-label', '--remove-label', '--milestone'], ['--clear-milestone', '--json']);
    return [operands?.length === 1 ? issueRef(operands[0]) : UNREAD_REF];
  }
  if (group === 'issue' && sub === 'split') {
    const parent = issueRef(operandsOf(args.slice(2), ['--label'], ['--chain', '--block-parent', '--json'])?.[0]);
    return [{ repo: parent.repo, n: null, created: true, unread: false }];
  }
  return [UNREAD_REF];
}
