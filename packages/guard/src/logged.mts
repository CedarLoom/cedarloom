// What the guard writes to CedarLoom's logs of a command: its calls without their secrets, the action log's entries and the target of a removal.
import { everyHeld, program, shown } from '@cedarloom/config/guard-names';
import type { RuleHolds, RuleId } from '@cedarloom/config/guard-rules';
import { type ActionEntry, actionOf, callKind, callShape } from './action-log.mts';
import { JUDGES } from './judges.mts';

// The words of a call as the watcher log may hold them: the value of a header, user, auth or cookie option, where a curl or HTTPie
// call to a tracker carries its token, left out, as a word after the option, attached to a short one (-uuser:pass) or after = on a long one.
const SECRET_OPTION = /^(?:-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer))$/;
export const logged = (words: string[]) => shown(words.map((w, i) => (SECRET_OPTION.test(words[i - 1] ?? '') ? '[redacted]' : w.replace(/^(-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer)=).+/s, '$1[redacted]'))).join(' '));

/** A rule a command met, with what holds of it. calls: those that met it, none where the guard judges the whole command. */
export type Met = Pick<RuleHolds, 'answer' | 'layer'> & { rule: RuleId; calls: string[][] };
// The action log's entries of a command's calls (packages/guard/src/action-log.mts), once each: every shell reading gives the calls again. refused: whether the
// guard refused the command. met: the rule that refused it, or each that asks or lets it pass. A rule that refuses, asks or names no call stands at every call,
// as it holds the whole command; one that lets a call pass stands at each call it names or its judge finds it in. Of a call nothing but such a rule names, and of
// one that shows or takes a token, the log keeps the shape alone.
export function actions(calls: string[][], command: string, refused: boolean, met: Met[]): ActionEntry[] {
  // A question stands before a rule that lets the same call pass.
  const asks = met.filter(({ answer }) => answer === 'ask'), ranked = [...asks, ...met.filter((m) => !asks.includes(m))];
  const whole = refused ? met[0] : asks[0] ?? met.find((m) => !m.calls.length);
  const seen = new Set<string>();
  const entries: ActionEntry[] = [];
  for (const words of calls) {
    const text = logged(words);
    if (seen.has(text)) continue;
    seen.add(text);
    const judged = everyHeld(() => JUDGES[program(words[0] ?? '')]?.(words.slice(1), command, false) ?? null);
    const own = refused ? undefined : ranked.find((m) => m.calls.some((c) => logged(c) === text)) ?? ranked.find((m) => m.rule === judged);
    const by = own ?? whole, rule = by ? { rule: by.rule, answer: by.answer, layer: by.layer } : {};
    const found = actionOf(words, judged);
    if (found) entries.push({ ...found, refused, ...rule, command: judged?.endsWith('-token') ? callShape(words) : text });
    else if (own || (by && !refused && !by.calls.length)) entries.push({ ...actionOf(words, by!.rule)!, kind: callKind(words), refused, ...rule, command: callShape(words) });
  }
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
