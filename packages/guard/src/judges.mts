// The judge of each program the guard reads, and the forges whose guard modules a command needs.
import { FILLED, program, SPLIT } from '@cedarloom/config/guard-names';
import type { RuleId } from '@cedarloom/config/guard-rules';
import { CALL_FILES } from './calls.mts';
import { callCategory, cliCategory } from './cedarloom.mts';
import { type Forge, forge, FORGES, load } from './forges.mts';
import { gitCategory } from './git.mts';
import { firstRefused, ghCategory } from './github.mts';
import { azRestCategory, CLIENTS, forgesOf, httpCategory } from './http.mts';
import { filled } from './unwrap.mts';

// The judge of each program the guard reads, by its name: the rule of a call's words after the program, or null. command: the
// whole tool command, read for GraphQL mutations so a query in a here-document counts too; allow: whether actions.removals passes the
// call's removal, which skips the removal rules and nothing else.
type Judge = (args: string[], command: string, allow: boolean) => RuleId | null;
export const JUDGES: Record<string, Judge> = {
  gh: ghCategory,
  glab: (args, command, allow) => forge('gitlab').glabCategory(args, command, allow),
  gt: (args, command, allow) => forge('gitea').gtCategory(args, command, allow),
  fj: (args, command, allow) => forge('gitea').fjCategory(args, command, allow),
  tea: (args, command, allow) => forge('gitea').teaCategory(args, command, allow),
  az: (args, command, allow) => forge('azure').azCategory(args, command, allow) ?? azRestCategory(args, command, allow),
  acli: (args, command, allow) => forge('jira').acliCategory(args, command, allow),
  git: gitCategory,
  // Marks each word after the command that a wrapper fills in with FILLED, as one an expansion fills in is; calls.mts marks the command.
  cedarloom: (args, command, allow) => cliCategory(args.map((w, k) => (k > 0 && filled(w) ? w + FILLED : w)), command, allow),
  ...Object.fromEntries(CALL_FILES.map((name): [string, Judge] => [name, callCategory])),
  ...Object.fromEntries(Object.keys(CLIENTS).map((name): [string, Judge] => [name, (args, command, allow) => httpCategory(name, args, command, allow)])),
};
// The judge of a program the shell fills in, which may be any program: the first rule of any program's judge, cedarloom's for the words as read.
const PROGRAMS = Object.entries(JUDGES).filter(([name]) => !CALL_FILES.includes(name)).map(([name, judge]) => (name === 'cedarloom' ? cliCategory : judge));
const anyJudge: Judge = (args, command, allow) => firstRefused(PROGRAMS.map((judge) => judge(args, command, allow)));
/** The judge of a call (its words with the SPLIT marks), or undefined for a program none reads. */
export const judgeOf = ([first = '']: string[]) => JUDGES[program(first)] ?? (filled(first) ? anyJudge : undefined);

// The forge of each CLI but gh.
const FORGE_OF: Record<string, Forge> = { glab: 'gitlab', gt: 'gitea', fj: 'gitea', tea: 'gitea', az: 'azure', acli: 'jira' };
/** Loads the guard modules of the forges the calls may reach, by their CLI or by the host and path of a request: every forge for a program the shell fills in. */
export async function loadForges(calls: string[][]) {
  for (const words of calls) {
    if (judgeOf(words) === anyJudge) return load(FORGES);
    const [first = '', ...args] = words.map((w) => w.replaceAll(SPLIT, ''));
    const own = FORGE_OF[program(first)];
    if (own) await load([own]);
    await load(forgesOf(program(first), args));
  }
}
