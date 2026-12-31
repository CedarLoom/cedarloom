// Where a git push goes, and the tags it names (docs/plugins/github.md#releases-and-tags), for the guard to judge each as a release (autonomy.actions.release). A push
// that names no tag is no release here: it pushes the branches its refspecs or the repository's settings name.
import { devNull, homedir, userInfo } from 'node:os';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { ownersRead } from '@cedarloom/config/guard-calls';
import { isWatched, program, shown } from '@cedarloom/config/guard-names';
import { originOf, originRepository } from '@cedarloom/contracts/names';
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import { sh } from '@cedarloom/shared/child';
import { pushedIn, readCalls } from './calls.mts';
import { charge, GIT_START, GIT_VALUES, SHELLS } from './commands.mts';
import { plainTag } from './github.mts';
import { lookup } from './lookups.mts';
import { lostFolder, whole } from './owner-files.mts';
import { NAMED, readShell } from './read-shell.mts';
import { unwrap } from './unwrap.mts';

// git push's options that take the next word as their value (git 2.50); others are switches or take theirs after = .
const VALUES = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo']);
// Switches that push tags the guard cannot name: every tag, the annotated tags a pushed commit reaches, and every ref. git takes any
// prefix of a long option that is only one's (and fails on one that is two's, which pushes nothing), so any prefix of these counts.
const ALL_TAGS = ['--tags', '--follow-tags', '--mirror'];
const pushesAllTags = (option: string) => option.length > 2 && ALL_TAGS.some((name) => name.startsWith(option.split('=', 1)[0]!));
// --delete and -d, alone or among bundled short switches: the names it gives are refs of the remote.
const deletes = (option: string) => (option.startsWith('--') ? option.length > 3 && '--delete'.startsWith(option.split('=', 1)[0]!) : /^-[a-z0-9]*d[a-z0-9]*$/i.test(option));

// The session's folder, where the lookups of local tags run; set by folder() once per command.
let session = '.';
// Whether the push may run in another repository than the session's, as the call's shell may start in another folder, and the branches the command
// makes before it; set by pushFolders.
let lost = false;
let made = new Set<string>();
// The branch a git command makes, given its words: checkout -b, switch -c, worktree add -b, branch <name> and branch -m [<old>] <new>.
function madeBranch([git, sub, ...words]: (string | null)[]): string | null | undefined {
  if (git !== 'git' || words.some((w) => /^(?:-h|--help)$/.test(w ?? ''))) return undefined;
  if (sub !== 'branch') return ['checkout', 'switch', 'worktree'].includes(sub ?? '') ? words[words.findIndex((w) => /^(?:-[bBcC]|--create)$/.test(w ?? '')) + 1 || words.length] : undefined;
  const [options, names] = [words.filter((w) => w?.startsWith('-')), words.filter((w) => !w?.startsWith('-'))];
  if (options.some((w) => !/^(?:-[fqmM]|--force|--quiet|--move)$/.test(w!))) return undefined;
  return options.some((w) => /^(?:-[mM]|--move)$/.test(w!)) ? names.at(-1) : names[0];
}
type Statement = NonNullable<ReturnType<typeof readShell>>['statements'][number];
// Programs that run no other one, and the git commands that may.
const RUNS_NOTHING = new Set(['[', 'cat', 'cd', 'echo', 'grep', 'head', 'ls', 'printf', 'rg', 'rm', 'sleep', 'tail', 'test']);
const GIT_RUNS = new Set(['bisect', 'rebase', 'submodule']);
// Whether text without its quotes names git and push after it.
const namesPush = (text: string) => { const bare = text.replace(/["'\\]/g, ''), at = bare.search(/\bgit(?=\s)/i); return at >= 0 && /\bpush\b/.test(bare.slice(at)); };
// Whether a statement of command may run a git push: git push itself, or another program whose words or here-document name one. A
// here-document that cat writes to a file runs nothing.
function mayPush({ args, words: [program, sub], redirects }: Statement, command: string): boolean {
  if (['git', 'gh'].includes(program ?? '') && /^[a-z]/.test(sub ?? '') && !GIT_RUNS.has(sub!)) return sub === 'push';
  const text = command.slice(args[0]?.from, args.at(-1)?.to);
  const saved = program === 'cat' && redirects.some(({ fd, op, to }) => /^1?$/.test(fd) && /^>[>|]?$/.test(op) && to !== null && !to.startsWith('/dev/'));
  return (!RUNS_NOTHING.has(program ?? '') && (namesPush(text) || (program === null && /\bpush\b/.test(text)))) || (!saved && redirects.some(({ doc }) => doc && namesPush(doc.body)));
}
// Whether a command of these words may lead a later push to another repository, or take the branch name away again.
const undoes = ([program, sub, ...words]: (string | null)[], name: string) => ['cd', 'chdir', 'popd', 'pushd'].includes(program ?? '') || (program === 'git' && (/^-(?:C|-git-dir|-work-tree)/.test(sub ?? '') || (sub === 'branch' && words.some((w) => /^(?:-[a-z]*[dm][a-z]*|--delete|--move)$/i.test(w ?? '')) && words.includes(name))));
// What the pushes of a command share, read once until the next command: git's answers, the push URLs, the settings and the folders of the line.
const known = new Map<string, boolean | null>();
export function folder(path: string) {
  session = path;
  known.clear();
  pushUrls.clear();
  settings.clear();
  lineFolders.clear();
}
export const sessionFolder = () => session;
// Where a relative path leads from dir, by its text and by the folders on disk (a symlink before a .. leads elsewhere than its text).
const physical = (dir: string, path: string) => path.split('/').reduce((here, part) => {
  if (part === '..') { try { return dirname(realpathSync(here)); } catch { return resolve(here, part); } }
  return part === '' || part === '.' ? here : resolve(here, part);
}, isAbsolute(path) ? '/' : dir);
const FILLED_WORD = /[\0$`]/;
// A word the guard cannot place as one folder: one the shell fills in, expands (a glob, a brace), unescapes or sends to a ~user's, or the
// previous folder (cd -).
// A path of over 2,048 characters is none either: following it takes time quadratic in its length.
const unplaced = (word: string) => word.length > 2048 || FILLED_WORD.test(word) || /[*?[{\\]|^~[^/]|^-$/.test(word);
const unquoted = (word: string) => word.replace(/"([^"]*)"|'([^']*)'/g, '$1$2');
const homed = (path: string) => (path === '' || path === '~' ? homedir() : path.startsWith('~/') ? resolve(homedir(), path.slice(2)) : path);
// The folders a path leads to from each of dirs; null where the path cannot be placed.
const reach = (dirs: string[], word: string): string[] | null => {
  const path = unquoted(word);
  if (unplaced(path)) return null;
  return [...new Set(dirs.flatMap((dir) => [resolve(dir, homed(path)), physical(dir, homed(path))]))];
};
// The folders git works in for the options before the subcommand: from itself, each folder -C leads to in turn, and each git directory
// or work tree named by --git-dir, --work-tree or a GIT_DIR of the command (values), which git resolves from the folder it works in
// last, so each is resolved from every folder before it; null where one is not placeable.
function repositoryFolders(options: string[], from: string, values: string[] = []): string[] | null {
  let moved = [from];
  const found = [from];
  const given = new Set(values);
  for (let i = 0; i < options.length; i++) {
    const a = options[i]!;
    const [, name = '', value] = /^(-C|--git-dir|--work-tree)$/.test(a) ? [a, a, options[++i] ?? ''] : /^(--git-dir|--work-tree)=(.*)$/s.exec(a) ?? [];
    if (value === undefined) continue;
    if (name === '-C') {
      const there = reach(moved, value);
      if (there === null) return null;
      moved = there;
      found.push(...there);
    } else given.add(value);
  }
  // Each from the folders -C led to, not from one another's: the count stays a product of the options, never a power of it.
  const stages = [...new Set(found)];
  for (const value of given) {
    const there = reach(stages, value);
    if (there === null) return null;
    found.push(...there);
  }
  const all = [...new Set(found)];
  return all.length <= MOST ? all : null;
}

// The folders a command's git may run in: the session's, and each folder a cd, pushd or chdir word of the command text reaches from any
// folder before it, as typed and with its quotes and backslashes removed; envs: the GIT_DIR, GIT_WORK_TREE and GIT_COMMON_DIR values it
// sets, which git takes the repository from. Null where one is a word the guard cannot place (the shell fills it in, a glob, a ~user,
// cd -, CDPATH). A cd to the repository's own top (`$(git rev-parse --show-toplevel)`, alone) stays in it. Every folder counts,
// whichever the push runs in.
const CD = /(?<![\w./~$@-])(?:cd|pushd|chdir)(?![\w./@-])((?:[0-9]*[<>]&[0-9-]+|[^;&|\n)])*)/g;
// env -C <folder> and env --chdir <folder> run their command in a folder too.
const ENV_CD = /\benv\b[^;&|\n]*?\s(?:-[a-zA-Z]*C\s*|--ch\w*[=\s])((?:"[^"]*"|'[^']*'|[^\s"';&|)])+)/g;
const GIT_ENV = /\bGIT_(?:DIR|WORK_TREE|COMMON_DIR)=((?:"[^"]*"|'[^']*'|[^\s"';&|)])*)/g;
// The operand of a cd: the first word that is no option (-P, -L, -e, -@, or one after --), quoted or not.
const TARGET = /^\s*(?:(?:-[A-Za-z@]+|--)\s+)*((?:"[^"]*"|'[^']*'|[^\s"'])*)/;
const MOST = 64;
const TOP = /(?<=^|[\s;&|(])"?\$\(git rev-parse --show-toplevel\)"?(?=[\s;&|)]|$)/g;
// All the redirects of a cd's words ( 2>, <file ) are no operand.
const REDIRECT = /\s*[0-9]*[<>]+\S*/g;
// The words of cd, pushd and chdir, GIT_DIR and env -C the guard reads, over the whole command: more than this are not read.
const MOST_TEXT = 4096;
// The command without the texts it gives its git commit calls: a commit message names no folder. A text a command of its own fills in
// stays, and so does every text of a command the guard cannot read whole.
function withoutMessages(command: string): string {
  const spans: [number, number][] = [];
  for (const { words, args, redirects } of readShell(command)?.statements ?? []) {
    const at = words[1] === '-C' ? 3 : 1;
    if (words[0] !== 'git' || words[at] !== 'commit') continue;
    for (const arg of args.slice(at + 1)) if (!arg.splits && (!arg.pieces.includes(null) || MESSAGE_DOC.test(command.slice(arg.from, arg.to)))) spans.push([arg.from, arg.to]);
    for (const { doc } of redirects) if (doc?.quoted) spans.push([doc.from, doc.from + doc.body.length]);
  }
  return spans.sort((a, b) => b[0] - a[0]).reduce((text, [from, to]) => `${text.slice(0, from)}x${text.slice(to)}`, command);
}
// "$(cat <<'EOF' ...)", text as the shell gives it.
const MESSAGE_DOC = /^"\$\(cat <<(['"])([\w.-]+)\1\n(?:(?!\2\n)[^\n]*\n)*\2\n\s*\)"$/;
function lookupFolders(text: string): { dirs: string[]; envs: string[] } | null {
  const command = withoutMessages(text);
  // CDPATH makes a relative cd lead elsewhere.
  if (/\bCDPATH=/.test(command.replace(/["'\\]/g, ''))) return null;
  let dirs = [session];
  const envs: string[] = [];
  const add = (word: string) => {
    const there = reach(dirs, word);
    if (there === null) return false;
    dirs = [...new Set([...dirs, ...there])];
    return dirs.length <= MOST;
  };
  const top = command.replace(TOP, '.');
  const stripped = top.replace(/["'\\]/g, '');
  const count = (text: string) => [...text.matchAll(CD), ...text.matchAll(GIT_ENV), ...text.matchAll(ENV_CD)].length;
  let read = 0;
  // The text without its quotes too, where that shows a word the quotes hid (c"d", GIT_D"IR"=); a quoted folder name alone does not.
  for (const text of count(stripped) > count(top) ? [top, stripped] : [top]) {
    for (const found of text.matchAll(CD)) {
      const words = (found[1] ?? '').replace(REDIRECT, ' ');
      const operand = TARGET.exec(words);
      const target = operand?.[1] ?? '';
      // A second operand (zsh swaps it into the working folder's name) or an empty one that is no redirect is not placed.
      const after = words.slice(operand?.[0].length ?? 0).replace(/["']/g, '').trim();
      read += words.length;
      if ((target === '' && /[^\s"']/.test(words)) || (after !== '' && !after.startsWith('#')) || /[$`\\]/.test(words) || read > MOST_TEXT || !add(target)) return null;
    }
    for (const [, value = ''] of [...text.matchAll(GIT_ENV), ...text.matchAll(ENV_CD)]) {
      envs.push(value);
      read += value.length;
      if (read > MOST_TEXT || !add(value)) return null;
    }
  }
  // An option that starts a push in a folder leads there from each of those, and moves no other push of the command.
  const started = pushedIn(command).map((folders) => folders.reduce<string[] | null>((from, folder) => {
    const there = from && from.length <= MOST ? reach(from, folder) : null;
    return there && [...new Set([...from!, ...there])];
  }, dirs));
  if (started.includes(null)) return null;
  dirs = [...new Set([...dirs, ...started.flat() as string[]])];
  return dirs.length <= MOST ? { dirs, envs } : null;
}
// The parts of a plain line: blanks; a redirect to another descriptor or /dev/null; what joins commands and the brackets of a subshell; and a word
// without a quote or in one pair, which holds nothing a shell expands or unquotes, also one that reads the word again.
const PART = /([ \t]+)|([12]?>[ \t]*\/dev\/null(?![^ \t;&|)])|[12]?>&[12](?![^ \t;&|)]))|(&&|\|\||[;|()])|(?:([\w@%+:,./-][\w@%+=:,./-]*)|'([^'"$`\\*?[\]{}\n\r]*)'|"([^'"$`\\*?[\]{}!\n\r]*)")(?![^ \t;&|)])/y;
// The builtins a plain line may call: they set nothing but the folder.
const PLAIN_BUILTINS = new Set(['cd', 'echo', 'false', 'pwd', 'true']);
// Programs that run the commands their words name, beside the wrappers.
const RUNS_WORDS = new Set([...SHELLS, 'parallel']);
// A git call as one key: its options before push, and the words after it.
const pushKey = (options: string[], rest: string[]) => JSON.stringify([options, rest]);
// The folders the pushes of a plain line may run in and those pushes (pushKey), or null for any other line, which lookupFolders reads. A plain line
// is a flat list of simple commands joined by ; && || or |, each word literal and each program a lowercase name, with cd to a literal folder and subshells that hold no push.
// Each push is judged in every folder one of them may run in, so none passes that would not pass there as a command of its own. A cd counts for what
// follows it in its own shell; the folder before it stays possible after a ; or ||, as the cd may have failed, or an || may have skipped it. Once a
// program ran, a folder may hold another repository than now, so each folder the line stood in before the push counts, outside its subshells.
function plainFolders(command: string): { dirs: string[]; pushes: Set<string> } | null {
  if (/\bGIT_|\bCDPATH\b/.test(command) || process.env['CDPATH'] || readShell(command) === null) return null;
  // now: the folders the next command may run in; failed: those it may run in once a command of its && list failed; skipped: an || stands before it.
  type Place = { now: string[]; failed: string[]; skipped: boolean };
  let at: Place = { now: [session], failed: [], skipped: false };
  const outer: Place[] = [], pushed = new Set<string>(), pushes = new Set<string>(), stood = new Set([session]);
  let ran = false;
  // The words of the command being read, as typed and as the shell gives them; closed: a subshell stands in its place; before: what joins it to the last one.
  let typed: string[] = [], words: string[] = [], closed = false, before = '';
  const both = () => [...new Set([...at.now, ...at.failed])];
  // Reads one command and what follows it; false where the line is not plain.
  const end = (after: string): boolean => {
    const [name = ''] = typed;
    if (closed ? typed.length : !/^[a-z][a-z0-9_.-]*$/.test(name) || RUNS_WORDS.has(name) || (NAMED.has(name) && !PLAIN_BUILTINS.has(name))) return false;
    // A wrapper runs the words after its own.
    const run = unwrap(words);
    if (typeof run === 'string' || run[0] !== words[0]) return false;
    const sub = words.findIndex((w, i) => i > 0 && !w.startsWith('-') && !GIT_VALUES.has(words[i - 1]!));
    if (name === 'git' && words[sub] === 'push') {
      if (outer.length) return false;
      for (const dir of ran || after === '|' ? stood : at.now) pushed.add(dir);
      pushes.add(pushKey(words.slice(1, sub), words.slice(sub + 1)));
      // A push may run a hook.
      ran = true;
    } else if (/\bpush\b/i.test(words.join(' '))) return false;
    else if (name && !PLAIN_BUILTINS.has(name)) ran = true;
    if (name === 'cd') {
      // The shell takes a .. off the path it came by, which the guard does not know.
      const there = words.length === 2 && /^(?!.*\.\.)[^-+~][^~]*$/.test(words[1]!) && before !== '|' && after !== '|' ? reach(at.now, words[1]!) : null;
      if (there === null) return false;
      if (at.skipped) at.now = [...new Set([...at.now, ...there])];
      else at = { ...at, now: there, failed: both() };
      if (!outer.length) for (const dir of there) stood.add(dir);
    }
    if (after === ';') at = { now: both(), failed: [], skipped: false };
    if (after === '||') at = { now: both(), failed: both(), skipped: true };
    [typed, words, closed, before] = [[], [], false, after];
    return at.now.length <= MOST && stood.size <= MOST;
  };
  PART.lastIndex = 0;
  for (let from = 0; from < command.length; from = PART.lastIndex) {
    const [, blank, redirect, join, bare, single, double] = PART.exec(command) ?? [];
    if (blank !== undefined || redirect !== undefined) continue;
    const word = bare ?? single ?? double;
    if (word !== undefined) {
      typed.push(command.slice(from, PART.lastIndex));
      words.push(word);
    } else if (join === '(') {
      if (typed.length || closed) return null;
      outer.push(at);
      at = { now: at.now, failed: [], skipped: false };
      before = '';
    } else if (join === undefined || !end(join)) return null;
    else if (join === ')') {
      const back = outer.pop();
      if (!back) return null;
      [at, closed] = [back, true];
    }
  }
  return end('') && !outer.length && pushed.size ? { dirs: [...pushed], pushes } : null;
}
// PowerShell reads a line by rules of its own: brackets start no subshell there. The tool's name tells it, or the user's login shell, which
// Codex runs under the name Bash.
let shLine = true;
export function shellTool(tool: unknown, env: NodeJS.ProcessEnv) {
  let login: string | null = null;
  try { login = userInfo().shell; } catch { /* no account entry */ }
  shLine = ![tool, login, env['SHELL']].some((name) => /\b(?:pwsh|powershell)\b/i.test(String(name)));
}
// What each push of a command reads of its text, whatever its own options: whether the session's folder is lost, the branches the command makes
// before its pushes where it is, and the folders of lookupFolders.
const lineFolders = new Map<string, { lost: boolean; made: Set<string>; plain: ReturnType<typeof plainFolders>; found: ReturnType<typeof lookupFolders> }>();
function readLine(command: string) {
  let line = lineFolders.get(command);
  if (line) return line;
  const lost = lostFolder(command, process.env);
  const statements = lost ? readShell(command)?.statements ?? [] : [];
  const pushes = statements.filter((s) => mayPush(s, command));
  // Those && alone joins to every push, so that each surely made its branch before it, in the repository the push runs in.
  const made = new Set(/\bGIT_(?:DIR|WORK_TREE|COMMON_DIR)\b/.test(command) || !pushes.length ? [] : statements.flatMap(({ words }, n) => {
    const name = pushes.every((p) => p.passed.has(n)) ? madeBranch(words) : undefined;
    return name && !statements.slice(n + 1, statements.lastIndexOf(pushes.at(-1)!) + 1).some((s) => undoes(s.words, name)) ? [name] : [];
  }));
  line = { lost, made, plain: lost || !shLine ? null : plainFolders(command), found: lookupFolders(command) };
  lineFolders.set(command, line);
  return line;
}
// The folders the lookups of a push run in: those of plainFolders for a push it read, else of lookupFolders, each moved by the git options (-C, --git-dir, --work-tree) and the GIT_DIR of
// the command; null where one does not exist (the command may make it) or is unplaced.
export function pushFolders(command: string, options: string[], rest: string[]): string[] | null {
  const line = readLine(command), found = line.plain?.pushes.has(pushKey(options, rest)) ? { dirs: line.plain.dirs, envs: [] } : line.found;
  lost = line.lost && !options.some((a, i) => options[i - 1] === '-C' && isAbsolute(homed(a)));
  made = lost ? line.made : new Set();
  if (found === null) return null;
  const placed = found.dirs.map((dir) => repositoryFolders(options, dir, found.envs));
  if (placed.includes(null)) return null;
  const all = [...new Set(placed.flat() as string[])];
  return all.every((dir) => existsSync(dir)) ? all : null;
}

// Whether a failed git call says there is nothing: it exits with the code that says no, or 128 where that means no repository (the push
// itself fails there). A folder that does not exist, git that does not run and a timeout cannot tell.
const nothing = (error: unknown, no: number, repository = true) => {
  const { status } = error as { status?: number | null };
  return status === no || (repository && status === 128);
};
// As GIT_START, for a call to a remote, which takes half a second and more.
const REMOTE_START = 25_000;
// git in dir for a call that reads the repository and runs nothing (config, show-ref, rev-parse, remote get-url), with no hook or
// fsmonitor: the repository's settings that make hookFreeGit refuse (a credential helper, an include) do not change what these read.
const reads = (dir: string, args: string[], timeout = 5000) => {
  const git = gitProgram();
  if (!git) throw new Error('git is in no absolute folder of PATH');
  return sh(dir, git, ['--no-optional-locks', '--no-replace-objects', '-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', ...args], timeout, { LC_ALL: 'C' });
};
// git's answer in dir: true where the call exits 0, false where it says no (nothing), null where it cannot tell (git refused to run, a
// timeout, an unreachable remote: repository is false for a call whose 128 means that). After a null the guard cannot tell. A call that
// reaches a remote runs through hookFreeGit.
function ask(dir: string, args: string[], no: number, env?: Record<string, string>, repository = true): boolean | null {
  const key = JSON.stringify([dir, args]);
  if (!known.has(key)) {
    charge(args[0] === 'ls-remote' ? REMOTE_START : GIT_START);
    try {
      if (args[0] === 'ls-remote') lookup(`whether the remote of the push has the tag ${args.at(-1)!.replace('refs/tags/', '')} (git ls-remote)`, () => hookFreeGit(dir, gitProgram(), 5000, env)(...args));
      else reads(dir, args);
      known.set(key, true);
    } catch (error) {
      known.set(key, nothing(error, no, repository) ? false : null);
    }
  }
  return known.get(key) ?? null;
}
// Whether the repository in dir has a local tag of that name; null where it cannot tell. A name the shell fills in reads as a branch.
const localTag = (name: string, dir: string) => (FILLED_WORD.test(name) ? false : ask(dir, ['show-ref', '--verify', '--quiet', `refs/tags/${name}`], 1));
// Where a push to remote goes: each of its push URLs (pushurl and pushInsteadOf, which ls-remote on the name would not read), or the word
// itself where it names no remote; where the push names none, those of every remote of the repository, as the settings that pick the
// default (remote.pushDefault, branch.<name>.pushRemote and remote) are the session's to write. Null where git cannot tell.
const pushUrls = new Map<string, string[] | null>();
function pushTargets(remote: string, dir: string): string[] | null {
  const key = JSON.stringify([dir, remote]);
  if (!pushUrls.has(key)) {
    charge(GIT_START);
    try {
      if (remote === '') {
        const names = reads(dir, ['remote']).split('\n').filter(Boolean);
        const each = names.length > 8 ? null : names.map((name) => pushTargets(name, dir));
        pushUrls.set(key, each === null || each.includes(null) ? null : each.flat() as string[]);
      } else pushUrls.set(key, reads(dir, ['remote', 'get-url', '--push', '--all', '--', remote]).split('\n').filter(Boolean));
    } catch (error) {
      pushUrls.set(key, remote !== '' && (error as { status?: number | null }).status === 2 ? [remote] : null);
    }
  }
  return pushUrls.get(key) ?? null;
}
// Whether dir holds a repository the push can run in (a folder of a cd may be the parent of one).
const isRepository = (dir: string) => ask(dir, ['rev-parse', '--git-dir'], 128, undefined, false);
// Whether the remote the push goes to has a tag of that name, which a deletion or a push to a bare destination reaches though no local tag
// of the name exists; null where it cannot tell (no network, no access). A name or remote the shell fills in reads as a branch's.
function remoteTag(name: string, remote: string, dir: string): boolean | null {
  if (FILLED_WORD.test(name + remote)) return false;
  const repository = isRepository(dir);
  if (repository !== true) return repository === false ? false : null;
  const urls = pushTargets(remote, dir);
  if (urls === null || urls.some((url) => url.startsWith('-'))) return null;
  const found = urls.map((url) => ask(dir, ['ls-remote', '--exit-code', '--tags', '--', url, `refs/tags/${name}`], 2, { GIT_TERMINAL_PROMPT: '0' }, false));
  return found.includes(true) ? true : found.includes(null) ? null : false;
}

// The settings of configured in dir as git config lists them, read once per folder and command; null where git could not read them.
const settings = new Map<string, string | null>();
function settingsOf(dir: string): string | null {
  let listed = settings.get(dir);
  if (listed !== undefined) return listed;
  charge(GIT_START);
  try {
    listed = reads(dir, ['config', '--null', '--get-regexp', '^(push\\.followtags|remote\\..*\\.(push|mirror))$']);
  } catch (error) {
    // 1: no such setting. Any other answer, as 128 for a config git cannot read, tells nothing.
    listed = nothing(error, 1, false) ? '' : null;
  }
  settings.set(dir, listed);
  return listed;
}
// The settings of the repositories that make a push name tags without a refspec: push.followTags, a remote's mirror, and a remote's push
// refspecs (which a push that names none pushes). all: some push sends every tag or ref; unsure: git config could not be read.
const FALSE = /^(?:false|no|off|[+-]?0+[kmg]?)$/i;
function configured(dirs: string[]) {
  const specs: string[] = [];
  let all = false;
  let unsure = false;
  for (const dir of dirs) {
    const listed = settingsOf(dir);
    if (listed === null) { unsure = true; continue; }
    for (const record of listed.split('\0').filter(Boolean)) {
      const [key = '', ...rest] = record.split('\n');
      const value = rest.join('\n');
      if (/\.push$/i.test(key)) specs.push(value);
      else if (rest.length === 0 || !FALSE.test(value.trim()) && value.trim() !== '') all = true;
    }
  }
  return { all, unsure, specs };
}

// Whether a push goes to a repository on this machine outside every watched checkout, where a tag the guard cannot tell is no release: remote is an
// absolute path written out, which is there or which the command's git init or clone makes, no origin there or around it names a repository
// the watcher reads (any counts while the config is unread), and no setting of dirs leads the path elsewhere.
export function pushesLocally(remote: string, dirs: string[] | null, command: string): boolean {
  if (!isAbsolute(remote) || remote.startsWith('//') || unplaced(remote) || /insteadof/i.test(command.replace(/["'\\]/g, ''))) return false;
  const path = whole(remote), there = existsSync(path);
  if (!there && !readCalls(command).calls.some(([name = '', ...args]) => program(name) === 'git' && args.some((w) => /^(?:init|clone)$/.test(w)) && args.some((w) => `/${remote}`.endsWith(`/${shown(w)}`)))) return false;
  let around = dirname(path);
  while (!existsSync(around)) around = dirname(around);
  try {
    return !(there ? [path, around] : [around]).some(watchedCheckout) && !(dirs ?? [session]).some((dir) => redirected(remote, dir));
  } catch {
    return false;
  }
}
// Whether the origin of the repository dir stands in is one the watcher reads.
function watchedCheckout(dir: string): boolean {
  charge(GIT_START);
  try {
    const repo = originRepository(reads(dir, ['remote', 'get-url', 'origin']).trim());
    return repo !== undefined && (!ownersRead() || isWatched(repo));
  } catch (error) {
    // 2: no such remote.
    if (nothing(error, 2)) return false;
    throw error;
  }
}
// Whether a setting of dir makes git push to another place than the path: a remote of that name, or a url.<base>.insteadOf that starts it.
function redirected(path: string, dir: string): boolean {
  charge(GIT_START);
  try {
    return reads(dir, ['config', '--null', '--get-regexp', '^(url\\..*\\.(push)?insteadof|remote\\..*\\.(push)?url)$']).split('\0').filter(Boolean).some((record) => {
      const [key = '', value = ''] = record.split('\n');
      return key.startsWith('url.') ? path.startsWith(value) : key.startsWith(`remote.${path}.`);
    });
  } catch (error) {
    if (nothing(error, 1, false)) return false;
    throw error;
  }
}

// Where the words of a push (after push) send it: the first operand, else --repo's value, and '' where they name nothing.
function destination(rest: string[]): string {
  let repo = '';
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--') return rest[i + 1] ?? repo;
    if (!a.startsWith('-') || a === '-') return a;
    if (a === '--repo') repo = rest[i + 1] ?? '';
    else if (a.startsWith('--repo=')) repo = a.slice(7);
    if (VALUES.has(a)) i++;
  }
  return repo;
}
// The remote or URL the settings of dir give a push that names none on the branch it stands on; '' where they give none, so git takes origin.
function defaultRemote(dir: string): string {
  charge(GIT_START);
  try {
    return reads(dir, ['for-each-ref', '--points-at=HEAD', '--format=%(HEAD)%(push:remotename)', 'refs/heads']).split('\n').find((line) => line.startsWith('*'))?.slice(1) ?? '';
  } catch {
    return '';
  }
}
// Whether the remote or address of a push is on this machine, belongs to the owner of dir's origin, is the only remote of dir or is a repository the
// watcher reads. dir is null where the guard cannot place the push.
function ownPlace(remote: string, dir: string | null): boolean {
  const urls = dir === null ? [remote] : pushTargets(remote, dir);
  const every = dir === null ? [] : pushTargets('', dir) ?? [], origin = dir === null ? null : pushTargets('origin', dir)?.[0] ?? null;
  if (!urls?.length) return false;
  if (every.length && every.every((url) => urls.includes(url))) return true;
  const ownerOf = (url: string) => { const at = originOf(url); return at && `${at.provider}:${at.repo.split('/', 1)[0]!.toLowerCase()}`; };
  const owner = origin === null ? undefined : ownerOf(origin);
  return urls.every((url) => {
    if (/^(?:file:\/\/|[/~]|\.\.?(?:\/|$))/.test(url) || (dir !== null && !url.includes(':') && existsSync(resolve(dir, url)))) return true;
    const repo = originRepository(url);
    return url === origin || (repo !== undefined && ((owner !== undefined && ownerOf(url) === owner) || (ownersRead() && isWatched(repo))));
  });
}
/** Whether a push (its words after push) goes, or may go, to a place that is not ownPlace. One that names no remote counts only where a setting names one. */
export function pushesElsewhere(rest: string[], dirs: string[] | null): boolean {
  const named = destination(rest);
  if (named === 'origin') return false;
  // A folder of a cd may be the parent of the repository.
  const here = (dirs ?? []).filter((dir) => isRepository(dir));
  if (named !== '') return here.length ? here.some((dir) => !ownPlace(named, dir)) : !ownPlace(named, null);
  return here.some((dir) => { const remote = defaultRemote(dir); return remote !== '' && remote !== 'origin' && !ownPlace(remote, dir); });
}

// What a refspec side is: a tag (its name), another ref, unread (a tag the guard cannot name as one), or unsure (a name that may be a
// tag or a branch).
type Ref = { tag: string } | 'other' | 'unread' | 'unsure';
const TAGS = /^(?:refs\/)?tags\//;
// A side by its form: refs/tags/<name> and tags/<name> a tag, a pattern that may reach refs/tags/ unread, another refs/ or pattern other;
// a bare name is the caller's.
function kind(word: string, name: (name: string) => Ref): Ref {
  if (TAGS.test(word)) return { tag: word.replace(TAGS, '') };
  if (word.includes('*')) {
    const fixed = word.slice(0, word.indexOf('*'));
    return ['refs/tags/', 'tags/'].some((tags) => tags.startsWith(fixed) || fixed.startsWith(tags)) ? 'unread' : 'other';
  }
  return word.startsWith('refs/') ? 'other' : name(word);
}

// The tags the words of a git push (after push) name, null where it names none. unread: a tag the guard cannot read as one name: all
// tags (--tags, --follow-tags, --mirror, a push.followTags or remote mirror setting), a pattern, a name the shell fills in. unsure: the
// guard cannot tell whether the push holds a tag, as where it cannot place the folder or reach the remote. A refspec names
// a tag as refs/tags/<name>, tags/<name> or tag <name>, as <src>:refs/tags/<name>, by a bare name the repository has a local tag of, by a
// bare name whose source is a tag, and, in a deletion or as a forced bare destination, by a bare name the remote has a tag of (asked
// with git ls-remote). A push that names no refspec pushes those the repository's settings give (remote.<name>.push).
// dirs: the folders the lookups run in (lookupFolders), null where the guard cannot place them; fresh: the command may make a tag first
// (git tag, fetch, pull, clone); either makes a bare name unsure. set: a -c or --config-env setting made every push follow tags;
// maybeSet: the command may set that first. remote: the remote as the push names it.
export function pushedTags(rest: string[], dirs: string[] | null, fresh: boolean, set: boolean, maybeSet: boolean): { tags: string[]; unread: boolean; unsure: boolean; remote: string } | null {
  const words: string[] = [];
  let all = set;
  let remove = false;
  let force = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--') { words.push(...rest.slice(i + 1)); break; }
    if (!a.startsWith('-') || a === '-') { words.push(a); continue; }
    if (pushesAllTags(a)) all = true;
    // -o<option>: a push option attached, whose letters are no switches.
    if (!/^-o./.test(a)) {
      if (deletes(a)) remove = true;
      if (/^--force/.test(a) || /^-[a-z0-9]*f[a-z0-9]*$/i.test(a)) force = true;
    }
    if (VALUES.has(a)) i++;
  }
  const tags: string[] = [];
  let unread = all;
  // The settings of a repository the guard cannot place may be any.
  let unsure = maybeSet || dirs === null;
  const take = (ref: Ref) => {
    if (ref === 'other') return;
    if (ref === 'unsure') { unsure = true; return; }
    const name = ref === 'unread' ? undefined : plainTag(ref.tag);
    if (name === undefined) unread = true;
    else tags.push(name);
  };
  // A name the repository has a local tag of is a tag, one it cannot tell of or the command may tag first is unsure.
  const local = (name: string): Ref => {
    if (fresh || dirs === null) return 'unsure';
    const found = dirs.map((dir) => localTag(name, dir));
    return found.includes(true) ? { tag: name } : found.includes(null) ? 'unsure' : 'other';
  };
  // HEAD and a name to push or delete that the repository has as a branch stay a branch, as does one to push that the command makes one;
  // any other name may be a tag where the push may run in another repository.
  const branch = (word: string, name = word.replace(/[~^].*$/, '')) => /^(?:HEAD|@|[0-9a-f]{40})$/.test(name.replace(/@\{.*$/, '') || '@') || (dirs ?? []).some((dir) => [`refs/heads/${name}`, `refs/remotes/origin/${name}`].some((ref) => ask(dir, ['show-ref', '--verify', '--quiet', ref], 1) === true));
  const placed = (names: (name: string) => Ref) => (name: string): Ref => { const ref = names(name); return lost && ref === 'other' && !FILLED_WORD.test(name) && !(names === local && made.has(name.replace(/[~^].*$/, ''))) && !branch(name) ? 'unsure' : ref; };
  const remote = words[0] ?? '';
  const remoteOrLocal = (name: string): Ref => {
    const here = local(name);
    if (dirs === null || here !== 'other') return here;
    // Once a push is unread or unsure no name matters, and each lookup of the remote may wait for its timeout.
    if (unread || unsure) return 'other';
    const found: (boolean | null)[] = [];
    for (const dir of dirs) {
      found.push(remoteTag(name, remote, dir));
      if (found.at(-1) !== false) break;
    }
    return found.includes(true) ? { tag: name } : found.includes(null) ? 'unsure' : 'other';
  };
  const none = (): Ref => 'other';
  const specs = words.slice(1);
  const parse = (list: string[], names: (name: string) => Ref) => {
    for (let i = 0; i < list.length; i++) {
      const forced = force || list[i]!.startsWith('+');
      const spec = list[i]!.replace(/^\+/, '');
      if (spec === 'tag' && i + 1 < list.length) {
        take({ tag: list[++i]!.replace(/^\+/, '') });
        continue;
      }
      const colon = spec.indexOf(':');
      if (colon < 0) {
        take(kind(spec, names));
        continue;
      }
      const src = spec.slice(0, colon);
      const dst = spec.slice(colon + 1);
      if (src === '') take(kind(dst, placed(remoteOrLocal)));
      else {
        const to = kind(dst, none);
        // A bare destination takes the kind of its source, and is a tag where the repository has one of the name, or the remote does and the
        // push is forced (a tag moves only so): git pushes to a ref the remote has by that name before it prepends the source's kind.
        if (to !== 'other' || dst.startsWith('refs/') || dst.includes('*')) take(to);
        else {
          const from = kind(src, placed(local));
          take(from === 'other' ? (forced ? placed(remoteOrLocal)(dst) : local(dst)) : typeof from === 'string' ? from : { tag: dst });
        }
      }
    }
  };
  parse(specs, placed(remove ? remoteOrLocal : local));
  if (dirs !== null) {
    const found = configured(dirs);
    if (found.all) unread = true;
    if (found.unsure) unsure = true;
    // No refspec on the command line: the repository's own settings say what the push sends.
    if (!specs.length) parse(found.specs, local);
  }
  return tags.length || unread || unsure ? { tags, unread, unsure, remote } : null;
}
