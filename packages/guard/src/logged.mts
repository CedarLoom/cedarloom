// What the guard writes to CedarLoom's logs of a command: its calls without their secrets, the action log's entries and the target of a removal.
import { everyHeld, program, shown } from '@cedarloom/config/guard-names';
import type { RuleId } from '@cedarloom/config/guard-rules';
import { type ActionEntry, actionOf, callShape, refusalAction } from './action-log.mts';
import { JUDGES } from './judges.mts';

// The words of a call as the watcher log may hold them: the value of a header, user, auth or cookie option, where a curl or HTTPie
// call to a tracker carries its token, left out, as a word after the option, attached to a short one (-uuser:pass) or after = on a long one.
const SECRET_OPTION = /^(?:-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer))$/;
export const logged = (words: string[]) => shown(words.map((w, i) => (SECRET_OPTION.test(words[i - 1] ?? '') ? '[redacted]' : w.replace(/^(-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer)=).+/s, '$1[redacted]'))).join(' '));

// The action log's entries of a command's calls (packages/guard/src/action-log.mts), once each: every shell reading gives the calls again. refused: the rule that
// refused the command. A refusal none of its calls has an entry for (a file write, a call the guard could not read) gets one of its own, by the tool of
// source: the paths of the files, else each call's shape alone, as nothing read which of its words is a secret.
export function actions(calls: string[][], command: string, source: { tool: string; paths: string[] }, refused?: RuleId): ActionEntry[] {
  const seen = new Set<string>();
  const entries: ActionEntry[] = [];
  for (const words of calls) {
    const text = logged(words);
    if (seen.has(text)) continue;
    seen.add(text);
    const found = actionOf(words, everyHeld(() => JUDGES[program(words[0] ?? '')]?.(words.slice(1), command, false) ?? null));
    if (found) entries.push({ ...found, refused: refused !== undefined, ...(refused ? { rule: refused } : {}), command: text });
  }
  if (refused && !entries.length) entries.push({ kind: source.tool, action: refusalAction(refused), refused: true, rule: refused, command: source.paths.join(' ') || [...new Set(calls.map(callShape))].join('; ') });
  return entries;
}

// The repository and the issue a removal call names, as -R or --repo, a repos/ endpoint or a URL, and the first number or tracker key
// (ENG-12) show them; the repository else, for a CLI that reads the checkout's remote, its origin; "?" for what it does not show. A guess
// for the watcher log only: it decides nothing.
const REMOVAL_REPO = /(?:^|\s)(?:-R|--repo)[ =](\S+)|\brepos\/([\w.-]+\/[\w.-]+)|\/\/[^/\s]+\/([\w.-]+\/[\w.-]+)\/(?:-\/)?(?:issues|pull)/;
const REMOVAL_ISSUE = /(?:^|[\s/#=])(\d+|[A-Z][A-Z0-9]*-\d+)(?=$|[\s?/"'])/;
export function removalTarget(call: string, origin: () => string | undefined): [string, string] {
  const [, flag, endpoint, url] = REMOVAL_REPO.exec(call) ?? [];
  return [flag ?? endpoint ?? url ?? (/^(?:gh|glab|gt|fj|tea) /.test(call) ? origin() : undefined) ?? '?', REMOVAL_ISSUE.exec(call)?.[1] ?? '?'];
}
