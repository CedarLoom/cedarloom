// The rule of cedarloom backlog apply --apply (packages/watcher/src/backlog.mts applyPlan), or null: each approved action of its plan is judged as
// the issue call it makes. A session can write the plan and its approvals itself, so they are no owner's consent.
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { resolveConfig } from '@cedarloom/config/resolve';
import { optionValues, ownerLabel, quickCategory, readyLabel, riskLabelIn, risksNamed } from '@cedarloom/config/guard-calls';
import { CLI_FILES, CLI_PACKAGE, fill, held, heldEdit, program, RUNNERS, scriptCommand, shown, SPLIT } from '@cedarloom/config/guard-names';
import { sessionFolder } from './git-push.mts';
import { issueRef, type ReadyRef, UNREAD_REF } from './ready.mts';

type Action = { issue?: unknown; approved?: unknown; kind?: unknown; reason?: unknown; body?: unknown; note?: unknown; add?: string[]; remove?: string[] };

// Whether the shell may give other words for word than the guard reads: an unquoted fill, "$@", a glob or a brace expansion.
const spreads = (word: string) => word.includes(SPLIT) || /[*?[{]|\$@/.test(word);
// Whether the words after backlog apply or setup may hold --apply: a word the shell fills in may be it, other than the plan's path in quotes.
export const applies = (args: string[]) => args.some((a, i) => a === '--apply' || spreads(a) || (fill(a) && args[i - 1] !== '--plan' && !a.startsWith('--plan=')));

// The words of a runner's call that name the command it runs: the CLI, a subcommand that runs a package, or an option without a value.
const runs = (word: string) => CLI_FILES.has(program(word)) || CLI_PACKAGE.test(shown(word)) || /^(?:exec|dlx|x|--|--?[a-z][a-z-]*)$/i.test(word);

// The first call that may apply another plan than the one the guard reads before the command runs, or undefined: one whose subcommand or
// a word the shell gives in another form, one beside a call that may write the plan or change the folder, one with a path in a home
// folder (~) or of a program (zsh's =name), or one with a relative path behind a runner's option, which may change the folder. calls: with the SPLIT marks; reads: whether a call only reads; writes: whether the
// command sends output to a file.
export function unreadPlan(command: string, calls: string[][], reads: (words: string[]) => boolean, writes: boolean): string[] | undefined {
  const backlog = calls.filter((words) => program(words[0] ?? '') === 'cedarloom' && words[1] === 'backlog' && (words[2] === 'apply' || fill(words[2] ?? '')));
  const applying = backlog.filter((words) => words[2] !== 'apply' || applies(words.slice(3)));
  if (!applying.length) return undefined;
  // The call itself, also as its runner's (npx @cedarloom/cli backlog apply ..., node .../backlog.mts apply ...).
  const own = new Set(backlog), said = new Set(backlog.map((words) => words.slice(2).join('\n')));
  const same = (words: string[]) => {
    if (own.has(words)) return true;
    const at = scriptCommand(words[0] ?? '') ? 0 : RUNNERS.has(program(words[0] ?? '')) ? words.findIndex((word, k) => k > 0 && !runs(word)) : -1;
    return at >= 0 && (words[at] === 'backlog' || scriptCommand(words[at]!) === 'backlog') && said.has(words.slice(at + 1).join('\n'));
  };
  const alone = !writes && calls.every((words) => same(words) || (reads(words) && program(words[0] ?? '') !== 'cd'));
  const moved = /\s-/.test(command.slice(0, command.indexOf('backlog')));
  return applying.find((words) => !alone || words[2] !== 'apply' || words.some(spreads) || /^[~=]/.test(planOf(words)) || (moved && !isAbsolute(planOf(words))));
}
const planOf = (args: string[]) => optionValues(args, '', 'plan').at(-1) ?? '';

// The repository and approved actions of the plan the words after backlog apply name; throws where they cannot be read.
function approved(args: string[]) {
  const plan = JSON.parse(readFileSync(resolve(sessionFolder(), planOf(args)), 'utf8')) as { repo: unknown; actions: Action[] };
  return { repo: plan.repo, actions: plan.actions.filter((a) => a.approved === true) };
}

// The issues whose approved actions add labels, each with those labels. args: the words after backlog apply.
function labelled(args: string[]): { ref: ReadyRef; add: string[] }[] {
  try {
    const { repo, actions } = approved(args);
    return actions.filter((a) => a.kind === 'labels').map((a) => ({ ref: typeof a.issue === 'number' ? issueRef(`${String(repo)}#${a.issue}`) : UNREAD_REF, add: a.add ?? [] }));
  } catch {
    return [];
  }
}
// The issues whose approved actions add the ready label (ready.mts), an unread one where none does.
export function backlogReadyRefs(args: string[]): ReadyRef[] {
  const refs = labelled(args).filter(({ add }) => readyLabel(add)).map(({ ref }) => ref);
  return refs.length ? refs : [UNREAD_REF];
}
// The risk labels the approved actions add, each with its issue.
export const backlogRisks = (args: string[]) => labelled(args).flatMap(({ ref, add }) => risksNamed(add).map((label) => ({ ...ref, label })));

// args: the words after backlog apply; allow: whether autonomy.actions.removals passes a removal or body edit.
export function backlogCategory(args: string[], allow: boolean) {
  if (!applies(args)) return null;
  let repo: unknown;
  let actions: Action[];
  try {
    ({ repo, actions } = approved(args));
  } catch {
    return held('cedarloom-plan-unread') ? 'cedarloom-plan-unread' : null;
  }
  const labels = actions.filter((a) => a.kind === 'labels');
  const added = labels.flatMap((a) => a.add ?? []);
  if ((ownerLabel(added) || riskLabelIn(labels.flatMap((a) => a.remove ?? []))) && held('cedarloom-owner-label')) return 'cedarloom-owner-label';
  if (!allow && actions.some((a) => a.kind === 'close' && a.reason !== 'completed') && held('github-removal')) return 'github-removal';
  // Another tracker's plan edits stay refused, as its own calls do.
  for (const a of actions.filter((a) => a.kind === 'edit' && a.body !== undefined)) {
    if ((resolveConfig({ project: null, repo: String(repo) }).providers.issues !== 'github' || heldEdit({ refs: [issueRef(`${String(repo)}#${String(a.issue)}`)], exact: [String(a.body)] })) && !allow && held('github-body')) return 'github-body';
  }
  // GitLab runs the quick actions of each text the plan posts.
  const texts = actions.flatMap((a) => [a.body, a.note]).filter((t) => t !== undefined);
  if (texts.length && resolveConfig({ project: null, repo: String(repo) }).providers.issues === 'gitlab') {
    for (const text of texts) {
      const quick = quickCategory(String(text), allow);
      if (quick) return quick;
    }
  }
  return readyLabel(added) && held('cedarloom-ready') ? 'cedarloom-ready' : null;
}
