// The tags a git push names (docs/plugins/github.md#releases-and-tags), for the guard to judge each as a release (actions.release). A push
// that names no tag is no release here: it pushes the branches its refspecs or the repository's settings name.
import { resolve } from 'node:path';
import { gitProgram, hookFreeGit } from '../../core/git.mts';
import { plainTag } from './github.mts';

// git push's options that take the next word as their value (git 2.50); others are switches or take theirs after = .
const VALUES = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo']);
// Switches that push tags the guard cannot name: every tag, the annotated tags a pushed commit reaches, and every ref. git takes any
// prefix of a long option that is only one's (and fails on one that is two's, which pushes nothing), so any prefix of these counts.
const ALL_TAGS = ['--tags', '--follow-tags', '--mirror'];
const pushesAllTags = (option: string) => option.length > 2 && ALL_TAGS.some((name) => name.startsWith(option.split('=', 1)[0]!));

// The session's folder, where the lookups of local tags run; set by folder() once per command.
let session = '.';
const known = new Map<string, boolean>();
export function folder(path: string) {
  session = path;
  known.clear();
}
// The folder git works in for the options before the subcommand: each -C, --git-dir and --work-tree moves the lookup there, as git
// reads the repository from it.
export function repositoryFolder(options: string[]) {
  return options.reduce((dir, a, i) => {
    if (/^(-C|--git-dir|--work-tree)$/.test(options[i - 1] ?? '')) return resolve(dir, a);
    const [, value] = /^--(?:git-dir|work-tree)=(.*)$/.exec(a) ?? [];
    return value === undefined ? dir : resolve(dir, value);
  }, session);
}
// Whether the repository in dir has a local tag of that name; false where it cannot tell (no repository, no git, a word the shell fills in).
function isTag(name: string, dir: string) {
  if (/[\0$`]/.test(name)) return false;
  const key = JSON.stringify([dir, name]);
  if (!known.has(key)) {
    try {
      hookFreeGit(dir, gitProgram(), 5000)('show-ref', '--verify', '--quiet', `refs/tags/${name}`);
      known.set(key, true);
    } catch {
      known.set(key, false);
    }
  }
  return known.get(key)!;
}

// What a refspec side is: a tag (its name), another ref, or unread (a tag the guard cannot name as one).
type Ref = { tag: string } | 'other' | 'unread';
const TAGS = /^(?:refs\/)?tags\//;
// A side by its form: refs/tags/<name> and tags/<name> a tag, a pattern that may reach refs/tags/ unread, another refs/ or pattern other;
// a bare name is the caller's.
function kind(word: string, bare: (name: string) => Ref): Ref {
  if (TAGS.test(word)) return { tag: word.replace(TAGS, '') };
  if (word.includes('*')) {
    const fixed = word.slice(0, word.indexOf('*'));
    return ['refs/tags/', 'tags/'].some((tags) => tags.startsWith(fixed) || fixed.startsWith(tags)) ? 'unread' : 'other';
  }
  return word.startsWith('refs/') ? 'other' : bare(word);
}

// The tags the words of a git push (after push) name, null where it names none. unread: a tag the guard cannot read as one name: all
// tags (--tags, --follow-tags, --mirror), a pattern, a name the shell fills in. A refspec names a tag as refs/tags/<name>, tags/<name>
// or tag <name>, as <src>:refs/tags/<name>, by a bare name the repository has a local tag of, or by a bare name whose source is a tag.
// dir: the folder the lookups of local tags run in; fresh: the command may make a tag first (git tag, fetch, pull, clone), so a bare
// name may be one.
export function pushedTags(rest: string[], dir: string, fresh: boolean): { tags: string[]; unread: boolean } | null {
  const words: string[] = [];
  let all = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--') { words.push(...rest.slice(i + 1)); break; }
    if (!a.startsWith('-') || a === '-') { words.push(a); continue; }
    if (pushesAllTags(a)) all = true;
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
  const bare = (name: string): Ref => (fresh ? 'unread' : isTag(name, dir) ? { tag: name } : 'other');
  const none = (): Ref => 'other';
  // The first word is the repository.
  const specs = words.slice(1);
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!.replace(/^\+/, '');
    if (spec === 'tag' && i + 1 < specs.length) {
      take({ tag: specs[++i]!.replace(/^\+/, '') });
      continue;
    }
    const colon = spec.indexOf(':');
    if (colon < 0) {
      take(kind(spec, bare));
      continue;
    }
    const src = spec.slice(0, colon);
    const dst = spec.slice(colon + 1);
    if (src === '') take(kind(dst, bare));
    else {
      const to = kind(dst, none);
      // A bare destination takes the kind of its source, and is a tag where the repository has one of the name: git pushes to a ref the
      // remote has by that name before it prepends the source's kind.
      if (to !== 'other' || dst.startsWith('refs/') || dst.includes('*')) take(to);
      else {
        const from = kind(src, bare);
        take(from === 'other' ? bare(dst) : from === 'unread' ? 'unread' : { tag: dst });
      }
    }
  }
  return named ? { tags, unread } : null;
}
