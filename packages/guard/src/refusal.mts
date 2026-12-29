// Judges a shell command: the first rule one of its calls breaks, as the refusal, or what it passes that a log keeps.
import type { Guarded } from '@cedarloom/config/config';
import { ownersRead } from '@cedarloom/config/guard-calls';
import { type BodyEdit, collectingEdits, held, passingFor, shown, SPLIT } from '@cedarloom/config/guard-names';
import { passedBy, type RuleId, RULES } from '@cedarloom/config/guard-rules';
import type { readyDecision } from '@cedarloom/config/ready-label';
import { aroundApp } from './app-calls.mts';
import { unreadPlan } from './backlog.mts';
import { type Edited, type Old, readEdits } from './body-edit.mts';
import { readCalls } from './calls.mts';
import { beside } from './commands.mts';
import { ranExtension } from './extension-run.mts';
import { folder } from './git-push.mts';
import { switchedByShell } from './host-switches.mts';
import { judgeOf, loadForges } from './judges.mts';
import { known } from './known-values.mts';
import { logged } from './logged.mts';
import { disk, namesOwnerFile } from './owner-files.mts';
import { type Added, relabels, riskRefs } from './ready-call.mts';
import { onlyReads, reads, withoutReads } from './reads.mts';
import { refuse, type Refused, textOf } from './texts.mts';
import { shellCategory } from './unread.mts';

// The refusal for a tool command with the values it gives its own variables written out (known-values.mts): what any of its texts is refused for.
export async function refusal(command: string, ...[allow, consent, ready, read, comment, env = process.env, cwd, until, olds]: Tail<typeof textRefusal>) {
  const found = [];
  const texts = known(command, env, cwd ?? '.');
  const all = () => texts.flatMap((text) => readCalls(text).calls.map(plain));
  for (const text of texts) {
    const one = await textRefusal(text, allow, consent, ready, read, comment, env, cwd, until, olds, all);
    if (one.refused) return { ...one, refused: explained(one.refused, text) };
    found.push(one);
  }
  const once = <T,>(things: T[]) => [...new Map(things.map((t) => [JSON.stringify(t), t])).values()];
  return { refused: null, removals: once(found.flatMap((f) => f.removals)), readied: once(found.flatMap((f) => f.readied)), edited: once(found.flatMap((f) => f.edited)) };
}
// The rules that refuse a call for a form alone, whatever it would do.
const UNREAD: ReadonlySet<RuleId> = new Set(['shell-unread', 'api-path-unread']);
// A here-document: the row it starts in, its body and the row that ends it.
const DOC = /(<<-?[ \t]*(['"\\]?)([\w.-]+)\2[^\n]*\n)(?:[^]*?\n)??([ \t]*\3)(?=\n|$)/g;
// The refusal of a call the guard cannot read, with how to write this one where the rule's own text leaves that open.
function explained(refused: Refused, text: string): Refused {
  const [call, ...more] = refused.calls ?? [];
  if (!UNREAD.has(refused.rule) || !call || text.length > 20_000) return refused;
  const key = (words: string[]) => plain(words).join('\n').replace(DOC, '$1$4');
  const find = (of: string) => readCalls(of).calls.find((words) => key(words) === key(call));
  const say = (reason: string) => refuse(refused.rule, call, { ...textOf(refused.rule), reason }, more);
  try {
    if (!find(text.replace(DOC, '$1$4'))) return say(`It stands in a here-document, whose lines count as commands because ${beside ? `\`${beside.slice(0, 80)}\`` : 'another program of the call'} may run them. Where that text is no shell script, write its file with the file edit tool first.`);
    const split = (find(text) ?? []).filter((w) => w.includes(SPLIT) && /\$[\w{(]|`/.test(w)).map((w) => `\`${shown(w).slice(0, 60)}\``);
    return refused.rule === 'shell-unread' && split.length && shellCategory(call) === null ? say(`Put double quotes around ${split.slice(0, 3).join(', ')} where it is one value, such as a number or a title, and write options out: without quotes the shell may split it into options.`) : refused;
  } catch {
    // Reading the text again went past the budget: the refusal stands as it was.
    return refused;
  }
}
type Tail<F extends (first: string, ...rest: never[]) => unknown> = Parameters<F> extends [string, ...infer R] ? R : never;

// A call's words without the SPLIT marks, as the judges read them.
const plain = (words: string[]) => words.map((w) => w.replaceAll(SPLIT, ''));
// A change of labels while no owner's label was read, which counts every label: the label rule refuses it and says why.
const LABEL_UNREAD = { description: 'a label change while the CedarLoom config could not be read', reason: "Until the config loads, every label change the guard reads is refused, whichever label it names; an owner's label stays refused after that. Fix the config error `cedarloom doctor` names, or update the CedarLoom plugin where the config holds keys it does not know." };
const stop = (...of: Parameters<typeof refuse>): Found => ({ refused: refuse(...of), removals: [], readied: [], edited: [] });
type Found = { refused: Refused | null; removals: string[]; readied: ReturnType<typeof readyDecision>['passes']; edited: Edited[] };
const setsLabel = (id: RuleId) => id.endsWith('-owner-label') || RULES[id].action === 'ready';
const isRemoval = (id: RuleId | null) => id !== null && RULES[id].action === 'removals';

// The refusal for one text of a tool command, or null, and each removal it lets through because allow passes its action (guard-rules.mts action;
// autonomy.actions.<action> in every watched repository, packages/config/src/hook-settings.mts hookSettings). consent: whether the owner consented to the command's
// removal. read: gets the command's calls, for the action log. comment: the calls that post an agent's comment unmarked. until: when the lookups of old texts end; olds: those read. all: the calls of every text of the command, whose risk labels count together.
async function textRefusal(command: string, allow: (action: Guarded, thing?: string | null) => boolean, consent: (calls: string[][]) => Promise<boolean>, ready: (words: string[], added: Added) => ReturnType<typeof readyDecision>, read: string[][], comment: (command: string, calls: string[][]) => string[][], env: NodeJS.ProcessEnv = process.env, cwd = '.', until = Infinity, olds = new Map<string, Old>(), all = (): string[][] => []): Promise<Found> {
  const removals = new Set<string>();
  // The calls that edit an issue's or a pull request's text, each with its edits (heldEdit).
  const edits: { words: string[]; sent: BodyEdit[] }[] = [];
  folder(cwd);
  // The ready decision of each call as written: every shell reading gives the call again, and gh reads an issue once for it.
  const readied = new Map<string, { rule: RuleId; words: string[]; decided: ReturnType<typeof ready> }>();
  // marked: each call's words with the SPLIT marks, which shellCategory reads; calls: as the judges read them.
  const { calls: marked, raw, redirects, written } = readCalls(command);
  const calls = marked.map(plain);
  read.push(...calls);
  await loadForges(marked);
  const writes = WRITE_REDIRECT.test(command.replace(QUIET_REDIRECT, ''));
  const plan = unreadPlan(command, marked, reads, writes);
  if (plan && held('cedarloom-plan-unread')) return stop('cedarloom-plan-unread', plan);
  const keys = disk();
  // Before the owner's files, which hold the extension store too.
  const ran = held('cedarloom-ext-run') ? ranExtension(command, raw, calls, cwd, env, keys) : null;
  if (ran) return stop('cedarloom-ext-run', ran.words, ran.said);
  let owned = namesOwnerFile(command, calls, redirects, cwd, env, keys);
  if (owned && (writes || (calls.some((words) => !reads(words)) && !onlyReads(command, raw)))) {
    // A file that only a read of the command names is not one it writes.
    const rest = withoutReads(command, (text) => readCalls(text).raw);
    if (rest !== command) {
      const beside = readCalls(rest);
      owned = namesOwnerFile(rest, beside.calls.map(plain), beside.redirects, cwd, env, keys);
    }
    if (owned) return stop(owned.rule, command, { ...textOf(owned.rule), reason: `The path that matched is \`${shown(owned.path).slice(0, 200)}\`. ${textOf(owned.rule).reason} Write a file that is not protected with your file tool, such as Write or Edit; it refuses a protected one too.` });
  }
  const switched = switchedByShell(command, calls, written, cwd, env, keys);
  if (switched) return stop(switched, command);
  if (aroundApp(command, raw, calls)) return stop('cedarloom-app', command);
  for (const [n, words] of calls.entries()) {
    const judge = judgeOf(marked[n]!);
    const sent: BodyEdit[] = [];
    const strict = collectingEdits(sent, () => judge?.(words.slice(1), command, false) ?? null);
    if (sent.length) edits.push({ words, sent });
    // Only a removal, a release, a run or a config edit reads the actions, which resolves the config; passed, the call is judged again
    // with the passes, which go on to the rest of the call: what else it holds is still refused.
    // The strict reading names no thing: its pass reads the action's row alone, and the judge again each thing against its lists.
    const pass = (id: RuleId, thing?: string) => { const action = passedBy(id); return action !== undefined && action !== 'removals' && allow(action, thing); };
    const row = strict && passedBy(strict);
    const again = row === 'removals' || (row != null && allow(row, null));
    const allowed = again && allow('removals');
    const rejudge = (removals: boolean) => collectingEdits([], () => passingFor(pass, () => judge?.(words.slice(1), command, removals) ?? null));
    const found = again ? rejudge(allowed) : strict;
    if (found === 'github-removal' && (await consent(calls))) continue;
    // The ready label passes where autonomy.actions.ready answers other than ask for each issue the call names, at its class.
    let passed = false;
    if (found && RULES[found].action === 'ready') {
      const text = logged(words);
      const decided = readied.get(text)?.decided ?? ready(words, new Map());
      readied.set(text, { rule: found, words, decided });
      passed = !decided.refused;
    }
    // A label refused because no owner's label was read names the unread config, not an owner's label.
    if (found && !passed) return stop(found, words, !ownersRead() && setsLabel(found) ? LABEL_UNREAD : undefined);
    // A removal it passed, logged: the one the strict reading found, or one a passed release or run stood before.
    if (allowed && (isRemoval(strict) || isRemoval(rejudge(false)))) removals.add(logged(words));
  }
  const [unmarked, ...others] = held('comment-unmarked') ? comment(command, calls) : [];
  if (unmarked) return stop('comment-unmarked', unmarked, undefined, others);
  // A call no judge refused but the shell builds unread, after the judges' refusals, which name more.
  const [unread, ...rest] = held('shell-unread') ? calls.filter((_, n) => shellCategory(marked[n]!) !== null) : [];
  if (unread) return stop('shell-unread', unread, undefined, rest);
  // Last, as it asks GitHub for each item's old text.
  const edited = new Map<string, Edited>();
  const shell = { command, calls, reads, cwd, olds, until };
  for (const { words, sent } of edits) {
    const { edited: read, unread, releases } = readEdits(sent, shell);
    if (releases && held('outside-line')) return stop('outside-line', words);
    if (!unread) for (const e of read) edited.set(JSON.stringify(e), e);
    else if (allow('removals')) removals.add(logged(words));
    else if (held('github-body')) return stop('github-body', words);
  }
  // A risk label the command adds counts beside the ready label, in whatever order the two stand; one on an issue the guard cannot tell counts for each.
  let added: Added = new Map();
  for (const words of readied.size ? all().filter(relabels) : []) {
    for (const { repo, n, created, label } of riskRefs(words)) {
      const key = `${repo?.toLowerCase()}#${n}`;
      if (repo !== null && n !== null) added?.set(key, [...(added.get(key) ?? []), label]);
      else if (!created) added = null;
    }
  }
  for (const [text, { rule, words }] of added?.size === 0 ? [] : readied) {
    const decided = ready(words, added);
    if (decided.refused) return stop(rule, words);
    readied.set(text, { rule, words, decided });
  }
  return { refused: null, removals: [...removals], readied: [...readied.values()].flatMap(({ decided }) => (decided.refused ? [] : decided.passes)), edited: [...edited.values()] };
}

const QUIET_REDIRECT = />&\d+|>\s*\/dev\/null\b/g;
const WRITE_REDIRECT = />/;
