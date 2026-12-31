// The guard's judge of git: a call that prints the stored credentials, runs an alias the guard cannot read, pushes a tag, which is a release, or pushes to another owner's repository.
import { held } from '@cedarloom/config/guard-names';
import { DEEP_ALIAS } from './calls.mts';
import { GIT_VALUES } from './commands.mts';
import { pushesElsewhere, pushesLocally, pushFolders, pushedTags } from './git-push.mts';
import { filled } from './unwrap.mts';
import { type RuleTexts, SHARED } from '@cedarloom/config/guard-rules';

// What each rule says, by its id (packages/guard/src/texts.mts).
export const TEXTS: RuleTexts<'git'> = {
  'git-alias-unread': { description: 'a git alias the guard cannot read: from an environment variable, or in a chain of aliases too long', reason: SHARED.ownerDoes, match: 'A git alias set from the environment, by a value the shell fills in, or through a long chain of aliases', examples: { refused: ['git -c "alias.p=$ALIAS" p'], passes: ['git -c alias.s=status s'] } },
  'git-credentials': { description: 'a command that prints or changes the gh token', reason: SHARED.ownerDoes, match: 'git credential fill, and the get of a credential helper', examples: { refused: ['git credential fill'], passes: ['git config credential.helper'] } },
  'git-tag-push': { ...SHARED.release, match: 'A git push that names a tag or sends all tags, by its words or by the settings of the repository', examples: { refused: ['git push origin --tags'], passes: ['git push origin HEAD'], when: 'no setting of the repository makes a push send tags' } },
  'git-push-unread': { description: 'a push it cannot read', reason: 'The guard cannot tell whether this is a branch or a tag; push it as one command of its own, from inside the repository. If that is refused too, ask the owner to push it.', match: 'A git push that may hold a tag, where the guard cannot tell', examples: { refused: ['git fetch --tags && git push origin topic'], passes: ['git push origin topic'], when: 'topic is a branch' } },
  'git-push-elsewhere': { description: "a push to a repository of another owner than origin's, or to a remote it cannot read", reason: 'Push to origin, or write out the remote. The owner pushes elsewhere themselves, or sets `guard.rules.git-push-elsewhere.action` to `allow` or `ask` in a terminal, with `cedarloom config set`.', match: "A git push to an address or a remote that is not on this machine, not of the owner of origin, not the only remote of the repository and not a repository the watcher reads", examples: { refused: ['git push https://example.com/p/q.git HEAD'], passes: ['git push origin HEAD', 'git push ../backup.git HEAD'] } },
};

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
// The rule of one git call (its words after git), or null: git credential fill and a credential helper's get print the stored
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
  if ((unread.has(sub) || args[0] === DEEP_ALIAS) && held('git-alias-unread')) return 'git-alias-unread';
  const rest = args.slice(i + 1);
  // A -c value the shell fills in may set an alias.
  if (args.slice(0, i).some((a, k) => args[k - 1] === '-c' && filled(a)) && held('git-alias-unread')) return 'git-alias-unread';
  if (sub.startsWith('credential') && (rest.includes(sub === 'credential' ? 'fill' : 'get') || rest.some(filled)) && held('git-credentials')) return 'git-credentials';
  // A push of a tag is a release, as gh release create is; a tag the call does not name as one tag is judged without one. A setting that
  // makes every push follow tags or sets a remote's refspecs or mirror names none either: set with -c or in the command (a git config
  // or GIT_CONFIG_* it runs first, which leaves the push unsure), or read from the repository's config by git-push.mts. fresh: the command
  // makes tags first.
  const options = args.slice(0, i);
  const huge = command.length > LONGEST;
  const set = options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))(=|$)/i.test(a) && options[k - 1] === '-c') || options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))=/i.test(options[k - 1] === '--config-env' ? a : a.startsWith('--config-env=') ? a.slice(13) : ''));
  const fresh = huge || [command, plainGit(command), bare(command)].some((text) => MAKES_TAGS.test(text));
  const dirs = sub === 'push' && !huge ? pushFolders(command, options, rest) : null, maybeSet = huge || SETS_PUSH.test(bare(command));
  const pushed = sub === 'push' ? pushedTags(rest, dirs, fresh, set, maybeSet) : null;
  if (pushed && [...pushed.tags, ...(pushed.unread ? [undefined] : [])].some((tag) => held('git-tag-push', tag))) return 'git-tag-push';
  if (pushed?.unsure && held('git-push-unread') && (maybeSet || !pushesLocally(pushed.remote, dirs, command))) return 'git-push-unread';
  return sub === 'push' && held('git-push-elsewhere') && pushesElsewhere(rest, dirs) ? 'git-push-elsewhere' : null;
}
