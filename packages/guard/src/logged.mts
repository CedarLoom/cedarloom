// What the guard writes to CedarLoom's logs of a command: its calls without their secrets, the action log's entries and the target of a removal.
import { everyHeld, onlyHeld, program, shown } from '@cedarloom/config/guard-names';
import { isOwn, type OwnId, type RuleHolds, type RuleId } from '@cedarloom/config/guard-rules';
import { HOSTS, isAgent } from '@cedarloom/hosts/registry';
import { type ActionEntry, actionOf, type Caller, callKind, callShape, refusalAction, workerAt } from './action-log.mts';
import { JUDGES } from './judges.mts';

// The words of a call as the watcher log may hold them: the value of a header, user, auth or cookie option, where a curl or HTTPie
// call to a tracker carries its token, left out, as a word after the option, attached to a short one (-uuser:pass) or after = on a long one.
const SECRET_OPTION = /^(?:-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer))$/;
export const logged = (words: string[]) => shown(words.map((w, i) => (SECRET_OPTION.test(words[i - 1] ?? '') ? '[redacted]' : w.replace(/^(-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer)=).+/s, '$1[redacted]'))).join(' '));

/** A rule a command met, with what holds of it. calls: those that met it, none where the guard judges the whole command. */
export type Met = Pick<RuleHolds, 'answer' | 'layer'> & { rule: RuleId | OwnId; calls: string[][] };
// The action log's entries of a command's calls (packages/guard/src/action-log.mts), once each: every shell reading gives the calls again. refused: whether the
// guard refused the command. met: the rule that refused it, or each that asks or lets it pass. A rule that refuses or asks stands at every call, as it holds the
// whole command; one that lets calls pass stands at those. A rule none of the calls has an entry for (a file write, a call the guard could not read) gets one of
// its own, by the tool of source: the paths of the files, else each call's shape alone, as nothing read which of its words is a secret. A call that shows or
// takes a token keeps its shape alone too.
export function actions(calls: string[][], command: string, source: { tool: string; paths: string[] }, refused: boolean, met: Met[]): ActionEntry[] {
  // A question stands before a rule that lets the same call pass.
  const asks = met.filter(({ answer }) => answer === 'ask'), ranked = [...asks, ...met.filter((m) => !asks.includes(m))].map((m) => ({ ...m, texts: new Set(m.calls.map(logged)) }));
  const as = ({ rule, answer, layer }: Met) => ({ rule, answer, layer });
  const seen = new Set<string>();
  const entries: ActionEntry[] = [];
  for (const words of calls) {
    const text = logged(words);
    if (seen.has(text)) continue;
    seen.add(text);
    const judge = () => JUDGES[program(words[0] ?? '')]?.(words.slice(1), command, false) ?? null;
    const judged = everyHeld(judge), found = actionOf(words, judged);
    if (!found) continue;
    const own = refused ? met[0] : ranked.find((m) => m.texts.has(text) || (!isOwn(m.rule) && onlyHeld(m.rule, judge) === m.rule)) ?? asks[0];
    entries.push({ ...found, refused, ...(own && as(own)), command: text, ...(judged?.endsWith('-token') && { kind: callKind(words), command: callShape(words) }) });
  }
  for (const m of met) {
    if (entries.some(({ rule }) => rule === m.rule)) continue;
    const shapes = new Set((refused || !m.calls.length ? calls : m.calls).map(callShape));
    entries.push({ kind: source.tool, action: refusalAction(m.rule), refused, ...as(m), command: source.paths.join(' ') || [...shapes].join('; ') });
  }
  return entries;
}

// Who makes a call, for the action log: the agent its hook names, the session and folder of the hook's input and the folder's repository; for a
// worker, the watcher's record of its job over all of these. A sandboxed worker's guard cannot read that record: the watcher names it (takeActions).
export function callerOf(agent: unknown, { session, folder }: { session: unknown; folder: string }, origin: () => string | undefined, env: NodeJS.ProcessEnv): Caller {
  // shortcut: only a Claude Code worker is marked, so a person's session of another agent in a running worker's worktree counts as that worker; mark the others' too if that misleads.
  const worker = isAgent(agent) && HOSTS[agent].workerSettings && !env['CEDARLOOM_WORKER'] ? undefined : workerAt(folder, env);
  const repo = worker?.repo ?? origin();
  return { ...(isAgent(agent) ? { agent } : {}), ...(typeof session === 'string' && /^[\w.:@-]{1,100}$/.test(session) ? { session } : {}), ...(repo === undefined ? {} : { repo }), ...worker };
}

// The repository and the issue a removal call names, as -R or --repo, a repos/ endpoint or a URL, and the first number or tracker key
// (ENG-12) show them; the repository else, for a CLI that reads the checkout's remote, its origin; "?" for what it does not show. A guess
// for the watcher log only: it decides nothing.
const REMOVAL_REPO = /(?:^|\s)(?:-R|--repo)[ =](\S+)|\brepos\/([\w.-]+\/[\w.-]+)|\/\/[^/\s]+\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:-\/)?(?:issues|work_items|pull)/;
const REMOVAL_ISSUE = /(?:^|[\s/#=])(\d+|[A-Z][A-Z0-9]*-\d+)(?=$|[\s?/"'])/;
export function removalTarget(call: string, origin: () => string | undefined): [string, string] {
  const [, flag, endpoint, url] = REMOVAL_REPO.exec(call) ?? [];
  return [flag ?? endpoint ?? url ?? (/^(?:gh|glab|gt|fj|tea) /.test(call) ? origin() : undefined) ?? '?', REMOVAL_ISSUE.exec(call)?.[1] ?? '?'];
}
