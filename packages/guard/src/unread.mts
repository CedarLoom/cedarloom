// Whether the shell builds a call in a form no judge reads.
import { program, shown, SPLIT } from '@cedarloom/config/guard-names';
import { GIT_VALUES } from './commands.mts';
import { REPLY } from './github.mts';
import { CLIENTS } from './http.mts';
import { filled } from './unwrap.mts';

// How many words name the command of a host CLI's call (gh pr merge); api, rest and invoke end it, and an option's value is no part.
const COMMAND_WORDS: Record<string, number> = { gh: 2, glab: 2, gt: 2, fj: 2, tea: 2, az: 3, acli: 3, git: 1 };
const OPTION_VALUES: Record<string, Set<string>> = { gh: new Set(['-R', '--repo']), glab: new Set(['-R', '--repo']), gt: new Set(['-R', '--repo', '--host', '--remote', '--cwd']), tea: new Set(['-r', '--repo', '-l', '--login', '-R', '--remote']), git: GIT_VALUES };
// The command words of the calls that only read, whatever options they get; gh run download too, which replaces no file.
const READS = new Set(['view', 'list', 'ls', 'status', 'diff', 'checks', 'show', 'search', 'watch']);
// shell-unread for a call the shell builds in a form no judge reads, else null:
// - a program an unquoted expansion fills in, which may hold a whole command line;
// - before a host CLI's last command word, a word the shell may split, or a command word it fills in (an option the guard does not know
//   to take a value takes none, so a filled word after it is a command word);
// - in a host CLI call that writes, or an HTTP client's, a word an unquoted expansion or a wrapper's argument fills in: the shell
//   splits it wherever the expansion stands (6$(printf '/merge -X PUT')), so it may hold options;
// - in cedarloom setup, such a word too, which may hold --yes.
// git's option values may be split: its judge reads only credential and alias calls. words: a call's words with the SPLIT marks.
// shortcut: a quoted "$value" stays one word and passes, though it may be one option (--add-label=x); refuse it too if sessions build options so.
export function shellCategory(words: string[]) {
  const [first = '', ...args] = words;
  if (first.includes(SPLIT)) return 'shell-unread';
  const name = program(first);
  if (name === 'cedarloom' && args[0] === 'setup' && args.some((w) => w.includes(SPLIT))) return 'shell-unread';
  const depth = COMMAND_WORDS[name];
  if (depth === undefined) return name in CLIENTS && args.some((w) => w.includes(SPLIT)) && !(name === 'curl' && readsOnly(args, CURL_WRITES)) ? 'shell-unread' : null;
  const command: string[] = [];
  let k = 0;
  while (k < args.length && command.length < depth) {
    const w = args[k++]!;
    if (w.includes(SPLIT) && (name !== 'git' || !w.startsWith('-'))) return 'shell-unread';
    if (w.startsWith('-')) {
      if (!w.includes('=') && OPTION_VALUES[name]?.has(w)) {
        if (name !== 'git' && (args[k] ?? '').includes(SPLIT)) return 'shell-unread';
        k++;
      }
      continue;
    }
    command.push(w);
    if (['api', 'rest', 'invoke'].includes(w)) break;
  }
  if (command.some(filled)) return 'shell-unread';
  if (name === 'git' || command.some((w) => READS.has(w)) || (name === 'gh' && args[0] === 'run' && args[1] === 'download')) return null;
  const rest = args.slice(k);
  return rest.some((w) => w.includes(SPLIT)) && !(name === 'gh' && command[0] === 'api' && (readsOnly(rest, GH_WRITES) || namedWrite(rest))) ? 'shell-unread' : null;
}
// Whether a request only reads: no option that writes, and each word the shell may split starts as written and is filled by plain variables
// alone, an id or a name within a path, or names curl's output file. A variable that stands alone, a substitution and a word that starts with one may be an option.
const readsOnly = (args: string[], writes: RegExp) => !args.some((w) => writes.test(w)) && args.every((w, i) => !w.includes(SPLIT) || WITHIN.test(shown(w)) || (/^(?:-[A-Za-z]*o|--output)$/.test(args[i - 1] ?? '') && /^\$(?:\w+|\{\w+\})[\w./-]*$/.test(shown(w))));
const WITHIN = /^[\w./:@][^$`]*(?:\$(?:\w|\{\w+\})[^$`]*)+$/;
// Whether the shell fills only named values into a GraphQL call, whose query the judge reads, or into a reply to a review comment.
const namedWrite = (args: string[]) => (args.includes('graphql') || args.some((w) => REPLY.test(shown(w)))) && args.every((w) => !w.includes(SPLIT) || REPLY.test(shown(w)) || (/^(?!query=)\w+=/.test(w) && WITHIN.test(shown(w))));
const GH_WRITES = /^-(?:i*[XfF]|-(?:method|field|raw-field|input))/;
// curl's options that send a method, a body, a file or a request the guard does not see, also bundled after switches.
const CURL_WRITES = /^(?:-[A-Za-z0-9#]*[XdFTK]|--(?:req|data|json|form|upload|config|url-query|next|variable|expand))/;
