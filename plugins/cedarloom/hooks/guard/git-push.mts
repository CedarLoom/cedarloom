// The tags a git push names (docs/plugins/github.md#releases-and-tags), for the guard to judge each as a release (actions.release). A push
// that names no tag is no release here: it pushes the branches its refspecs or the repository's settings name.
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { gitProgram, hookFreeGit } from '../../core/git.mts';
import { plainTag } from './github.mts';

// git push's options that take the next word as their value (git 2.50); others are switches or take theirs after = .
const VALUES = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo']);
// Switches that push tags the guard cannot name: every tag, the annotated tags a pushed commit reaches, and every ref. git takes any
// prefix of a long option that is only one's (and fails on one that is two's, which pushes nothing), so any prefix of these counts.
const ALL_TAGS = ['--tags', '--follow-tags', '--mirror'];
const pushesAllTags = (option: string) => option.length > 2 && ALL_TAGS.some((name) => name.startsWith(option.split('=', 1)[0]!));
// --delete and -d, alone or among bundled short switches: the names it gives are refs of the remote.
const deletes = (option: string) => (option.startsWith('--') ? option.length > 3 && '--delete'.startsWith(option.split('=', 1)[0]!) : /^-[a-z]*d[a-z]*$/i.test(option));

// The session's folder, where the lookups of local tags run; set by folder() once per command.
let session = '.';
const known = new Map<string, boolean | null>();
export function folder(path: string) {
  session = path;
  known.clear();
}
// The folder git works in for the options before the subcommand: each -C, --git-dir and --work-tree moves the lookup there, as git
// reads the repository from it.
export function repositoryFolder(options: string[], from = session) {
  return options.reduce((dir, a, i) => {
    if (/^(-C|--git-dir|--work-tree)$/.test(options[i - 1] ?? '')) return resolve(dir, a);
    const [, value] = /^--(?:git-dir|work-tree)=(.*)$/.exec(a) ?? [];
    return value === undefined ? dir : resolve(dir, value);
  }, from);
}

// The folders a command's git may run in: the session's, each folder a cd, pushd or chdir of the command text reaches in turn, and each
// GIT_DIR or GIT_WORK_TREE it sets, as git takes the repository from those; null where one is a word the shell fills in, a ~user or a
// cd to the previous folder, which the guard cannot place. Every folder counts, whichever the push runs in.
const CD = /(?:^|[;&|(\n{]|\b(?:then|do|else)\b)\s*(?:cd|pushd|chdir)\b([^;&|\n)]*)/g;
const GIT_ENV = /\bGIT_(?:DIR|WORK_TREE)=("[^"]*"|'[^']*'|[^\s;&|)]*)/g;
const FILLED_WORD = /[\0$`]/;
const unquoted = (word: string) => word.replace(/^(["'])(.*)\1$/s, '$2');
// The operand of a cd: the first word that is no option (-P, -L, -e, -@, or one after --), quoted or not.
const TARGET = /^\s*(?:(?:-[A-Za-z@]+|--)\s+)*("[^"]*"|'[^']*'|\S*)/;
export function lookupFolders(command: string): string[] | null {
  const dirs = [session];
  for (const [, words = ''] of command.matchAll(CD)) {
    const target = TARGET.exec(words)?.[1] ?? '';
    if (target === '-' || FILLED_WORD.test(target) || /^~[^/]/.test(target)) return null;
    const path = unquoted(target);
    dirs.push(resolve(dirs.at(-1)!, path === '' || path === '~' ? homedir() : path.startsWith('~/') ? resolve(homedir(), path.slice(2)) : path));
  }
  for (const [, value = ''] of command.matchAll(GIT_ENV)) {
    if (FILLED_WORD.test(value)) return null;
    const path = unquoted(value);
    dirs.push(...dirs.map((d) => resolve(d, path)));
  }
  return [...new Set(dirs)];
}

// Whether a failed git call says there is nothing: it exits with the code that says no, 128 (no repository: the push itself fails there),
// or its folder does not exist.
const nothing = (error: unknown, no: number, repository = true) => {
  const { status, code } = error as { status?: number | null; code?: string };
  return status === no || (repository && status === 128) || code === 'ENOENT';
};
// git's answer in dir: true where the call exits 0, false where it says no (nothing), null where it cannot tell (git refused to run, a
// timeout, an unreachable remote: repository is false for a call whose 128 means that). A null counts as a tag.
function ask(dir: string, args: string[], no: number, env?: Record<string, string>, repository = true): boolean | null {
  const key = JSON.stringify([dir, args]);
  if (!known.has(key)) {
    try {
      hookFreeGit(dir, gitProgram(), 5000, env)(...args);
      known.set(key, true);
    } catch (error) {
      known.set(key, nothing(error, no, repository) ? false : null);
    }
  }
  return known.get(key) ?? null;
}
// Whether the repository in dir has a local tag of that name; null where it cannot tell. A name the shell fills in reads as a branch.
const localTag = (name: string, dir: string) => (FILLED_WORD.test(name) ? false : ask(dir, ['show-ref', '--verify', '--quiet', `refs/tags/${name}`], 1));
// Whether the remote the push goes to has a tag of that name, which a deletion or a push to a bare destination reaches though no local tag
// of the name exists; null where it cannot tell (no network, no access). A name or remote the shell fills in reads as a branch's.
const remoteTag = (name: string, remote: string, dir: string) => (FILLED_WORD.test(name + remote) ? false : remote.startsWith('-') ? null : ask(dir, ['ls-remote', '--exit-code', '--tags', '--', remote, `refs/tags/${name}`], 2, { GIT_TERMINAL_PROMPT: '0' }, false));

// The settings of the repositories that make a push name tags without a refspec: push.followTags, a remote's mirror, and a remote's push
// refspecs (which a push that names none pushes). all: some push sends every tag or ref, or git config could not be read.
function configured(dirs: string[]) {
  const specs: string[] = [];
  let all = false;
  for (const dir of dirs) {
    let listed: string;
    try {
      listed = hookFreeGit(dir, gitProgram(), 5000)('config', '--get-regexp', '^(push\\.followtags|remote\\..*\\.(push|mirror))$');
    } catch (error) {
      if (!nothing(error, 1)) all = true;
      continue;
    }
    for (const line of listed.split('\n').filter(Boolean)) {
      const [key = '', value = ''] = line.split(/ (.*)/s);
      if (/\.push$/i.test(key)) specs.push(value);
      else if (/^(true|yes|on|[1-9]\d*|)$/i.test(value.trim())) all = true;
    }
  }
  return { all, specs };
}

// What a refspec side is: a tag (its name), another ref, or unread (a tag the guard cannot name as one).
type Ref = { tag: string } | 'other' | 'unread';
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
// tags (--tags, --follow-tags, --mirror, a push.followTags or remote mirror setting), a pattern, a name the shell fills in. A refspec names
// a tag as refs/tags/<name>, tags/<name> or tag <name>, as <src>:refs/tags/<name>, by a bare name the repository has a local tag of, by a
// bare name whose source is a tag, and, in a deletion or as a forced bare destination, by a bare name the remote has a tag of (asked
// with git ls-remote). A push that names no refspec pushes those the repository's settings give (remote.<name>.push).
// dirs: the folders the lookups run in (lookupFolders), null where the guard cannot place them; fresh: the command may make a tag first
// (git tag, fetch, pull, clone); either makes a bare name unread. set: a -c or --config-env setting made every push follow tags.
export function pushedTags(rest: string[], dirs: string[] | null, fresh: boolean, set = false): { tags: string[]; unread: boolean } | null {
  const words: string[] = [];
  let all = set;
  let remove = false;
  let force = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--') { words.push(...rest.slice(i + 1)); break; }
    if (!a.startsWith('-') || a === '-') { words.push(a); continue; }
    if (pushesAllTags(a)) all = true;
    if (deletes(a)) remove = true;
    if (/^--force/.test(a) || /^-[a-z]*f[a-z]*$/i.test(a)) force = true;
    if (VALUES.has(a)) i++;
  }
  const tags: string[] = [];
  let unread = all;
  let named = all;
  const take = (ref: Ref) => {
    if (ref === 'other') return;
    named = true;
    const name = ref === 'unread' ? undefined : plainTag(ref.tag);
    if (name === undefined) unread = true;
    else tags.push(name);
  };
  // A name the repository has a local tag of is a tag, one it cannot tell of is unread.
  const local = (name: string): Ref => {
    if (fresh || dirs === null) return 'unread';
    const found = dirs.map((dir) => localTag(name, dir));
    return found.includes(true) ? { tag: name } : found.includes(null) ? 'unread' : 'other';
  };
  const remote = words[0] ?? '';
  const remoteOrLocal = (name: string): Ref => {
    const here = local(name);
    if (dirs === null || here !== 'other') return here;
    const found = dirs.map((dir) => remoteTag(name, remote, dir));
    return found.includes(true) ? { tag: name } : found.includes(null) ? 'unread' : 'other';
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
      if (src === '') take(kind(dst, remoteOrLocal));
      else {
        const to = kind(dst, none);
        // A bare destination takes the kind of its source, and is a tag where the repository has one of the name, or the remote does and the
        // push is forced (a tag moves only so): git pushes to a ref the remote has by that name before it prepends the source's kind.
        if (to !== 'other' || dst.startsWith('refs/') || dst.includes('*')) take(to);
        else {
          const from = kind(src, local);
          take(from === 'other' ? (forced ? remoteOrLocal(dst) : local(dst)) : from === 'unread' ? 'unread' : { tag: dst });
        }
      }
    }
  };
  parse(specs, remove ? remoteOrLocal : local);
  if (dirs === null) {
    // The settings of a repository the guard cannot place may be any.
    unread = true;
    named = true;
  } else {
    const found = configured(dirs);
    if (found.all) { unread = true; named = true; }
    // No refspec on the command line: the repository's own settings say what the push sends.
    if (!specs.length) parse(found.specs, local);
  }
  return named ? { tags, unread } : null;
}
