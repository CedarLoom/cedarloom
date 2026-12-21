// The tags a git push names (docs/plugins/github.md#releases-and-tags), for the guard to judge each as a release (actions.release). A push
// that names no tag is no release here: it pushes the branches its refspecs or the repository's settings name.
import { execFileSync } from 'node:child_process';
import { gitProgram } from '../../core/git.mts';
import { FILLED } from './categories.mts';
import { plainTag } from './github.mts';

// git push's options that take the next word as their value (git 2.50); others are switches or take theirs after = .
const VALUES = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo']);
// Switches that push tags the guard cannot name: every tag, the annotated tags a pushed commit reaches, and every ref.
const ALL_TAGS = new Set(['--tags', '--follow-tags', '--mirror']);

// The git options (before the subcommand) that point git at another repository, for a lookup of the tags that repository has.
export function repositoryOptions(options: string[]): string[] {
  return options.flatMap((a, i) => (options[i - 1] === '-C' || options[i - 1] === '--git-dir' || options[i - 1] === '--work-tree' ? [] : a === '-C' || a === '--git-dir' || a === '--work-tree' ? [a, options[i + 1] ?? ''] : /^--(git-dir|work-tree)=/.test(a) ? [a] : []));
}

// Whether the folder's repository has a local tag of that name: null where it cannot tell (the name has a part the shell fills in, no git,
// no repository). The folder is the session's, set by folder().
let cwd = '.';
const known = new Map<string, boolean | null>();
export function folder(path: string) {
  cwd = path;
  known.clear();
}
function isTag(name: string, options: string[]): boolean | null {
  if (name.includes(FILLED) || /[$`]/.test(name)) return null;
  const key = JSON.stringify([options, name]);
  if (!known.has(key)) {
    let found: boolean | null = null;
    try {
      const git = gitProgram();
      if (git) {
        execFileSync(git, [...options, 'show-ref', '--verify', '--quiet', `refs/tags/${name}`], { cwd, timeout: 5000, stdio: 'ignore', windowsHide: true });
        found = true;
      }
    } catch (error) {
      // Exit 1: no such ref.
      found = (error as { status?: number }).status === 1 ? false : null;
    }
    known.set(key, found);
  }
  return known.get(key) ?? null;
}

// What a refspec side is: a tag (its name), another ref, or unread.
type Ref = { tag: string } | 'other' | 'unread';
function refOf(word: string, options: string[]): Ref {
  if (word.startsWith('refs/tags/')) return { tag: word.slice('refs/tags/'.length) };
  if (word.startsWith('refs/')) return 'other';
  const found = isTag(word, options);
  return found === null ? 'unread' : found ? { tag: word } : 'other';
}

// The tags the words of a git push (after push) name, null where it names none. unread: a tag the guard cannot read as one name: all
// tags (--tags, --follow-tags, --mirror), a pattern, a word the shell fills in or one it cannot look up. A refspec names a tag as
// refs/tags/<name> or tag <name>, as <src>:refs/tags/<name>, or by a bare name the repository has a local tag of (a tag of the
// remote alone, deleted by a bare name, is read as a branch).
export function pushedTags(rest: string[], options: string[]): { tags: string[]; unread: boolean } | null {
  const words: string[] = [];
  let all = false;
  let repo = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--') { words.push(...rest.slice(i + 1)); break; }
    if (!a.startsWith('-') || a === '-') { words.push(a); continue; }
    if (ALL_TAGS.has(a.split('=', 1)[0]!)) all = true;
    if (a === '--repo' || a.startsWith('--repo=')) repo = true;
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
  // The first word is the repository unless --repo names it.
  const specs = words.slice(repo ? 0 : 1);
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!.replace(/^\+/, '');
    if (spec === 'tag' && i + 1 < specs.length) {
      take({ tag: specs[++i]!.replace(/^\+/, '') });
      continue;
    }
    const colon = spec.indexOf(':');
    if (colon < 0) {
      take(refOf(spec, options));
      continue;
    }
    const src = spec.slice(0, colon);
    const dst = spec.slice(colon + 1);
    if (dst.startsWith('refs/tags/')) take({ tag: dst.slice('refs/tags/'.length) });
    else if (dst.startsWith('refs/')) continue;
    else if (src === '') take(refOf(dst, options));
    // A bare destination takes the kind of its source: a tag's ref goes to a tag.
    else {
      const from = refOf(src, options);
      take(from === 'other' ? 'other' : from === 'unread' ? 'unread' : { tag: dst || from.tag });
    }
  }
  return named ? { tags, unread } : null;
}
