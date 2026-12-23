// The guard's judge of git: a call that prints the stored credentials, runs an alias the guard cannot read or pushes a tag, which is a release.
import { GIT_ALIAS, held, PUSH_UNSURE, RELEASE, TOKEN } from '@cedarloom/config/guard-names';
import { DEEP_ALIAS } from './calls.mts';
import { GIT_VALUES } from './commands.mts';
import { pushFolders, pushedTags } from './git-push.mts';
import { filled } from './unwrap.mts';

// A command that makes tags before its push may: git tag, clone, a fetch or pull of tags (--tags, --tag, -t among bundled switches, a tag
// refspec), an update-ref of refs/tags or from --stdin, fast-import and an unbundle, as the subcommand after git's own options (each with
// an optional value, quoted or not). Read as typed, with a quoted or escaped git as git, and with its quotes and backslashes removed,
// anywhere in the command text: one after the push, or in an echo, counts too. The tags a plain fetch or pull follows are not read.
const WORD = String.raw`(?:"[^"]*"|'[^']*'|\\.|[^\s;&|)"'\\])+`;
const GIT_OPTION = String.raw`-${WORD}(?:\s+(?!-)${WORD})?`;
// A command that sets what a push sends before it pushes: git config of push.followTags or a remote's push or mirror, a remote added as a
// mirror, a file that sets them (-c include.path, the environment's own config files and settings, a write to .git/config, ~/.gitconfig or
// a git config file). Anywhere in the command text, as MAKES_TAGS is, and with its quotes removed. A write by other means (a link, a script)
// is not read.
const SETS_PUSH = /\bpush\.followtags\b|\bremote\.[^=;&|\n]*?\.(?:push|mirror)\b|\bremote\b[^;&|\n]*--mi\w*|\binclude(?:if)?\.[^=\n]*path\b|\b(?:GIT_CONFIG\w*|XDG_CONFIG_HOME|HOME)=|(?:>|\b(?:tee|sed|cp|mv|perl|python\d*|node|echo|printf|ln|dd|install)\b|\bgit\s+config\s+(?:-f|--file))[^\n]*(?:\.git\/config|\.gitconfig|\bgit\/config)\b/i;
const MAKES_TAGS = new RegExp(String.raw`\bgit\s+(?:${GIT_OPTION}\s+)*(?:(?:tag|clone|fast-import)(?=[\s;&|)]|$)|bundle\s+unbundle(?=[\s;&|)]|$)|(?:fetch|pull)\s[^;&|\n]*(?:(?<=\s)--ta\w*|(?<=\s)-[a-zA-Z0-9]*t[a-zA-Z0-9]*(?=[\s;&|)]|$)|(?<=\s)tag\s|refs\/tags\/)|update-ref\s[^;&|\n]*(?:tags\/|--s\w*)|symbolic-ref\s[^;&|\n]*tags\/)`);
const bare = (command: string) => command.replace(/["'\\]/g, '');
// The command with each quoted or escaped piece that holds no space unquoted (g'i't, git "" , 'tag'), so a quoted space elsewhere does not split a word.
const plainGit = (command: string) => command.replace(/"[^"\s]*"|'[^'\s]*'|\\[^\s]/g, (m) => (m[0] === '\\' ? m.slice(1) : m.slice(1, -1)));
// A command this long is not read: the guard takes it for one that makes tags and sets config, and places no folder.
const LONGEST = 20_000;
// The category of one git call (its words after git), or null: git credential fill and a credential helper's get print the stored
// credentials, the gh token among them where gh is the helper.
export function gitCategory(args: string[], command: string) {
  let i = 0;
  // Aliases --config-env sets from an environment variable, whose value the guard cannot see.
  const unread = new Set<string>();
  for (; (args[i] ?? '').startsWith('-'); i += GIT_VALUES.has(args[i] ?? '') ? 2 : 1) {
    const env = args[i] === '--config-env' ? args[i + 1] : args[i]?.startsWith('--config-env=') ? args[i]?.slice(13) : undefined;
    if (env !== undefined && /^alias\./i.test(env)) unread.add((env.slice(6).split('=')[0] ?? '').toLowerCase());
  }
  // A case-insensitive file system finds git-credential-<name> in any case.
  const sub = (args[i] ?? '').toLowerCase();
  if (unread.has(sub) || args[0] === DEEP_ALIAS) return GIT_ALIAS;
  const rest = args.slice(i + 1);
  // A -c value the shell fills in may set an alias.
  if (args.slice(0, i).some((a, k) => args[k - 1] === '-c' && filled(a))) return GIT_ALIAS;
  if (sub.startsWith('credential') && (rest.includes(sub === 'credential' ? 'fill' : 'get') || rest.some(filled))) return TOKEN;
  // A push of a tag is a release, as gh release create is; a tag the call does not name as one tag is judged without one. A setting that
  // makes every push follow tags or sets a remote's refspecs or mirror names none either: set with -c or in the command (a git config
  // or GIT_CONFIG_* it runs first, which leaves the push unsure), or read from the repository's config by git-push.mts. fresh: the command
  // makes tags first.
  const options = args.slice(0, i);
  const huge = command.length > LONGEST;
  const set = options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))(=|$)/i.test(a) && options[k - 1] === '-c') || options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))=/i.test(options[k - 1] === '--config-env' ? a : a.startsWith('--config-env=') ? a.slice(13) : ''));
  const fresh = huge || [command, plainGit(command), bare(command)].some((text) => MAKES_TAGS.test(text));
  const pushed = sub === 'push' ? pushedTags(rest, huge ? null : pushFolders(command, options), fresh, set, huge || SETS_PUSH.test(bare(command))) : null;
  if (pushed && [...pushed.tags, ...(pushed.unread ? [undefined] : [])].some((tag) => held(RELEASE, tag))) return RELEASE;
  return pushed?.unsure && held(PUSH_UNSURE) ? PUSH_UNSURE : null;
}
