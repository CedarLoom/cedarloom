// Judges a shell command: the first rule one of its calls breaks, as the refusal, or what it passes that a log keeps.
import type { Guarded } from '@cedarloom/config/config';
import { optionValues, ownersRead } from '@cedarloom/config/guard-calls';
import { BODY, type BodyEdit, collectingEdits, COMMENT, HOST_SWITCH, LABEL, LABEL_UNREAD, NEXT, OWNER_FILE, passingFor, PLAN_UNREAD, program, READY, RELAXED, REMOVAL, REMOVALS, SHELL_UNREAD, shown, SPLIT } from '@cedarloom/config/guard-names';
import type { readyDecision } from '@cedarloom/config/ready-label';
import { unreadPlan } from './backlog.mts';
import { type Edited, type Old, readEdits, sentText } from './body-edit.mts';
import { readCalls } from './calls.mts';
import { folder } from './git-push.mts';
import { switchedByShell } from './host-switches.mts';
import { judgeOf, loadForges } from './judges.mts';
import { known } from './known-values.mts';
import { logged } from './logged.mts';
import { disk, namesOwnerFile } from './owner-files.mts';
import { cedarloomReadyRefs } from './ready.mts';
import { criticalRefs, type Sent } from './ready-call.mts';
import { reads } from './reads.mts';
import { shellCategory } from './unread.mts';

// The refusal for a tool command with the values it gives its own variables written out (known-values.mts): what any of its texts is refused for.
export async function refusal(command: string, ...[allow, consent, ready, read, comment, env = process.env, cwd]: Tail<typeof textRefusal>) {
  const found = [];
  // Agents give a hook 30 seconds or more, and one lookup may take 10.
  const until = Date.now() + 15_000;
  const olds = new Map<string, Old>();
  for (const text of known(command, env, cwd ?? '.')) {
    const one = await textRefusal(text, allow, consent, ready, read, comment, env, cwd, until, olds);
    if (one.reason) return one;
    found.push(one);
  }
  const once = <T,>(things: T[]) => [...new Map(things.map((t) => [JSON.stringify(t), t])).values()];
  return { reason: null, removals: once(found.flatMap((f) => f.removals)), readied: once(found.flatMap((f) => f.readied)), edited: once(found.flatMap((f) => f.edited ?? [])) };
}
type Tail<F extends (first: string, ...rest: never[]) => unknown> = Parameters<F> extends [string, ...infer R] ? R : never;

// The refusal for one text of a tool command, or null, and each removal it lets through because allow passes its action (guard-names.mts RELAXED;
// actions.<action> in every watched repository, packages/config/src/hook-settings.mts hookSettings). consent: whether the owner consented to the command's
// removal. read: gets the command's calls, for the action log. comment: the call that posts an agent's comment unmarked. until: when the lookups of old texts end; olds: those read.
async function textRefusal(command: string, allow: (action: Guarded, thing?: string | null) => boolean, consent: (calls: string[][]) => Promise<boolean>, ready: (words: string[], sent: Sent) => ReturnType<typeof readyDecision>, read: string[][], comment: (command: string, calls: string[][]) => string[] | undefined, env: NodeJS.ProcessEnv = process.env, cwd = '.', until = Infinity, olds = new Map<string, Old>()) {
  const removals = new Set<string>();
  // The calls that edit an issue's or a pull request's text, each with its edits (heldEdit).
  const edits: { words: string[]; held: BodyEdit[] }[] = [];
  folder(cwd);
  // The ready decision of each call as written: every shell reading gives the call again, and gh reads an issue once for it.
  const readied = new Map<string, { words: string[]; decided: ReturnType<typeof ready> }>();
  // marked: each call's words with the SPLIT marks, which shellCategory reads; calls: as the judges read them.
  const { calls: marked, redirects, written } = readCalls(command);
  const calls = marked.map((words) => words.map((w) => w.replaceAll(SPLIT, '')));
  read.push(...calls);
  await loadForges(marked);
  const writes = WRITE_REDIRECT.test(command.replace(QUIET_REDIRECT, ''));
  const plan = unreadPlan(command, marked, reads, writes);
  if (plan) return { reason: `CedarLoom guard refused ${PLAN_UNREAD}: \`${shown(plan.join(' ')).slice(0, 120)}\`. ${NEXT[PLAN_UNREAD]}`, removals: [], readied: [] };
  const keys = disk();
  if (namesOwnerFile(command, calls, redirects, cwd, env, keys) && (writes || calls.some((words) => !reads(words)))) {
    return { reason: `CedarLoom guard refused ${OWNER_FILE}: \`${shown(command).slice(0, 120)}\`. ${NEXT[OWNER_FILE]}`, removals: [], readied: [] };
  }
  if (switchedByShell(command, calls, written, cwd, env, keys)) {
    return { reason: `CedarLoom guard refused ${HOST_SWITCH}: \`${shown(command).slice(0, 120)}\`. ${NEXT[HOST_SWITCH]}`, removals: [], readied: [] };
  }
  for (const [n, words] of calls.entries()) {
    const judge = judgeOf(marked[n]!);
    const held: BodyEdit[] = [];
    const strict = collectingEdits(held, () => judge?.(words.slice(1), command, false) ?? null);
    if (held.length) edits.push({ words, held });
    // Only a removal, a release, a run or a config edit reads the actions, which resolves the config; passed, the call is judged again
    // with the passes, which go on to the rest of the call: what else it holds is still refused.
    // The strict reading names no thing: its pass reads the action's row alone, and the judge again each thing against its lists.
    const pass = (category: string, thing?: string) => RELAXED[category] !== undefined && allow(RELAXED[category], thing);
    const again = strict !== null && (REMOVALS.has(strict) || (RELAXED[strict] !== undefined && allow(RELAXED[strict], null)));
    const allowed = again && allow('removals');
    const rejudge = (removals: boolean) => collectingEdits([], () => passingFor(pass, () => judge?.(words.slice(1), command, removals) ?? null));
    const found = again ? rejudge(allowed) : strict;
    if (found === REMOVAL && (await consent(calls))) continue;
    // The ready label passes where actions.ready answers other than ask for each issue the call names, at its class.
    let passed = false;
    if (found === READY) {
      const text = logged(words);
      const decided = readied.get(text)?.decided ?? ready(words, new Map());
      readied.set(text, { words, decided });
      passed = !decided.refused;
    }
    // A label refused because no owner's label was read names the unread config, not an owner's label.
    const named = passed ? null : (found === LABEL || found === READY) && !ownersRead() ? LABEL_UNREAD : found;
    if (named) return { reason: `CedarLoom guard refused ${named}: \`${shown(words.join(' ')).slice(0, 120)}\`. ${NEXT[named] ?? 'The owner does this themselves.'}`, removals: [], readied: [] };
    // A removal it passed, logged: the one the strict reading found, or one a passed release or run stood before.
    if (allowed && (REMOVALS.has(strict ?? '') || REMOVALS.has(rejudge(false) ?? ''))) removals.add(logged(words));
  }
  const plain = comment(command, calls);
  if (plain) return { reason: `CedarLoom guard refused ${COMMENT}: \`${shown(plain.join(' ')).slice(0, 120)}\`. ${NEXT[COMMENT]}`, removals: [], readied: [] };
  // A call no judge refused but the shell builds unread, after the judges' refusals, which name more.
  const unread = calls.find((_, n) => shellCategory(marked[n]!) !== null);
  if (unread) return { reason: `CedarLoom guard refused ${SHELL_UNREAD}: \`${shown(unread.join(' ')).slice(0, 120)}\`. ${NEXT[SHELL_UNREAD]}`, removals: [], readied: [] };
  // Last, as it asks GitHub for each item's old text.
  const edited = new Map<string, Edited>();
  const shell = { command, calls, reads, cwd, olds, until };
  let sent: Sent = new Map();
  const sends = (repo: string | null, n: string | null, text: string | null) => { sent?.set(`${repo?.toLowerCase()}#${n}`, [...(sent.get(`${repo?.toLowerCase()}#${n}`) ?? []), text]); };
  for (const { words, held } of edits) {
    const read = readEdits(held, shell);
    if (read) for (const { text, ...e } of read) { edited.set(JSON.stringify(e), e); sends(e.repo, e.n, text); }
    else if (allow('removals')) { removals.add(logged(words)); sent = null; }
    else return { reason: `CedarLoom guard refused ${BODY}: \`${shown(words.join(' ')).slice(0, 120)}\`. ${NEXT[BODY]}`, removals: [], readied: [] };
  }
  // A text the command gives the issue beside the ready label counts as the one it has, in whatever order the two run.
  for (const [name = '', ...args] of readied.size ? calls : []) {
    if (program(name) !== 'cedarloom' || args[0] !== 'issue' || args[1] !== 'edit') continue;
    const [texts, files] = [optionValues(args.slice(2), '', 'body').map(shown), optionValues(args.slice(2), '', 'body-file').map(shown)];
    if (texts.length + files.length) for (const { repo, n } of cedarloomReadyRefs(args)) {
      if (repo === null || n === null) sent = null;
      else sends(repo, n, sentText({ texts, files }, shell));
    }
  }
  // So does the critical risk label a call adds: the issue is critical, in whatever order the labels stand, and an edit of an issue it cannot tell counts for each.
  for (const words of readied.size ? calls : []) {
    const edits = words[1] === 'api' || (words[1] === 'issue' && words[2] === 'edit');
    for (const { repo, n, created } of criticalRefs(words)) {
      if (repo !== null && n !== null) sends(repo, n, null);
      else if (edits && !created) sent = null;
    }
  }
  for (const [text, { words }] of sent?.size === 0 ? [] : readied) {
    const decided = ready(words, sent);
    if (decided.refused) return { reason: `CedarLoom guard refused ${READY}: \`${shown(words.join(' ')).slice(0, 120)}\`. ${NEXT[READY]}`, removals: [], readied: [] };
    readied.set(text, { words, decided });
  }
  return { reason: null, removals: [...removals], readied: [...readied.values()].flatMap(({ decided }) => (decided.refused ? [] : decided.passes)), edited: [...edited.values()] };
}

const QUIET_REDIRECT = />&\d+|>\s*\/dev\/null\b/g;
const WRITE_REDIRECT = />/;
