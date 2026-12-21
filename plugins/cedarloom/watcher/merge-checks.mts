// The path checks of the watcher's merge (docs/watcher/follow-ups.md#sensitive-paths): which changed files are the owner's, which no command could quote, and
// which package.json files change what runs on install and in CI.
import { isDeepStrictEqual } from 'node:util';

// [path, read] pairs of a tree's links, read() giving the link's target.
type Tree = [path: string, read: () => string][];
type ChangedFile = { path: string; previousPath: string | null; status: string };
type Sides = (path: string) => { base: string | null; head: string | null };
type Manifest = Record<string, unknown>;

// A path entry covers the file or folder it names and everything below it.
const under = (file: string, entry: string): boolean => { const folder = entry.replace(/\/$/, ''); return file === folder || file.startsWith(`${folder}/`); };
// One fold for the path tests: a checkout on macOS or Windows opens .Claude, a long s (U+017F) in place of an s and a decomposed accent as the files the entries name.
const fold = (path: string): string => path.normalize('NFKC').toUpperCase().toLowerCase();
// A file that can define a container by its name alone, in any folder: a container's own commands run on the host.
const CONTAINER = /^(\.env.*|.*(dockerfile|containerfile).*|.*compose.*\.ya?ml)$/;
// lefthook's config and its -local overlay in every format it reads: the hooks it installs run these commands on the host.
const LEFTHOOK = /^\.?lefthook(-local)?\.(ya?ml|toml|jsonc?)$/;
const named = (paths: string[], names: string[], containers = true): ((file: string) => boolean) => {
  const entries = paths.map(fold), segments = names.map(fold);
  return (file) => {
    const path = fold(file), parts = path.split('/');
    return entries.some((entry) => under(path, entry)) || parts.some((segment) => segments.includes(segment)) || (containers && [CONTAINER, LEFTHOOK].some((re) => re.test(parts.at(-1) ?? '')));
  };
};

// Links a checkout follows on the way to one path before it gives up (Linux's MAXSYMLINKS), and lookups over all sensitive paths before every path counts as reached.
const HOPS = 40;
const STEPS = 100_000;

// What a checkout of a tree looks up to open its sensitive paths: the ownerOnlyPaths entries, the links with a sensitive name, and the links
// under a path reached, to a fixpoint. Each link is followed as the file system does, on its raw text; paths are folded only to compare.
// walked holds every path looked up, a link's own path included, and reached the paths the lookups end at. tree holds [path, read] pairs,
// read() giving the link's target, so only a link on the way costs a read.
function walk(entries: string[], isNamed: (file: string) => boolean, tree: Tree): { walked: string[]; reached: string[] } {
  const links = new Map<string, { path: string; read: () => string }[]>();
  for (const [path, read] of tree) {
    let target: string | undefined;
    const key = fold(path);
    links.set(key, [...(links.get(key) ?? []), { path, read: () => (target ??= read()) }]);
  }
  const walked = new Set<string>(), reached = new Set<string>(), seen = new Map<string, number>();
  let steps = 0;
  // parts is the place so far, above the number of folders the path climbed over the top.
  const go = (parts: string[], rest: string[], hops: number, above: number): void => {
    // The same place with the same path left leads where it led before, unless more hops are left now.
    const state = `${above}\0${fold(parts.join('/'))}\0${rest.join('/')}`;
    if ((seen.get(state) ?? Infinity) <= hops) return;
    seen.set(state, hops);
    for (let i = 0; i < rest.length; i++) {
      if (++steps > STEPS) { reached.add(''); return; }
      const part = rest[i] ?? '';
      if (part === '' || part === '.') continue;
      if (part === '..') { if (parts.length) parts = parts.slice(0, -1); else above++; continue; }
      // Above the top, the checkout's own folder names are unknown: as many names as the path climbed may lead back in.
      if (above) { above--; continue; }
      parts = [...parts, part];
      const key = fold(parts.join('/'));
      walked.add(key);
      // Links whose paths fold alike, and a folder that folds alike beside them, which the loop goes on through: a checkout opens one of them.
      for (const link of hops < HOPS ? links.get(key) ?? [] : []) {
        const target = link.read().split('/');
        // An absolute target may name the checkout's own folder, at any depth.
        if (target[0] !== '') go(parts.slice(0, -1), [...target, ...rest.slice(i + 1)], hops + 1, above);
        else for (let j = 1; j < target.length; j++) go([], [...target.slice(j), ...rest.slice(i + 1)], hops + 1, 0);
      }
    }
    if (!above) reached.add(fold(parts.join('/')));
  };
  const started = new Set<string>();
  const paths = tree.map(([path]): [string, string] => [path, fold(path)]);
  let todo = [...entries, ...paths.map(([path]) => path).filter(isNamed)];
  while (todo.length && !reached.has('')) {
    for (const path of todo) if (!started.has(path)) { started.add(path); go([], path.replace(/\/$/, '').split('/'), 0, 0); }
    todo = paths.filter(([path, key]) => !started.has(path) && [...reached].some((r) => under(key, r))).map(([path]) => path);
  }
  return { walked: [...walked], reached: [...reached] };
}

// The files that are the owner's: under a merge.ownerOnlyPaths entry, with a merge.ownerOnlyNames entry as a path segment, or named like a
// container file or a lefthook config (unless merge.ownerOnlyContainers is false), and, through the links of tree ([path, read] pairs of the base branch), at or under a path such a
// lookup ends at, or at or above a path it looks up: a change there sends the lookup elsewhere.
export function ownerOnly(policy: { merge: { ownerOnlyPaths: string[]; ownerOnlyNames: string[]; ownerOnlyContainers?: boolean } }, files: string[], tree: Tree): string[] {
  const { ownerOnlyPaths, ownerOnlyNames, ownerOnlyContainers } = policy.merge;
  const isNamed = named(ownerOnlyPaths, ownerOnlyNames, ownerOnlyContainers);
  const { walked, reached } = walk(ownerOnlyPaths, named([], ownerOnlyNames, ownerOnlyContainers), tree);
  return files.filter((file) => {
    const path = fold(file);
    return isNamed(file) || reached.some((r) => r === '' || under(path, r)) || walked.some((w) => under(w, path));
  });
}
// Paths nobody types into a command: a single quote ends the quotes a path stands in, and a control character or a line break starts another line.
export const unsafe = (files: string[]): string[] => files.filter((file) => /['\p{Cc}\p{Zl}\p{Zp}]/u.test(file));

// A package.json in any folder, as a checkout that ignores case opens it.
export const isManifest = (path: string): boolean => fold(path.split('/').at(-1) ?? '') === 'package.json';
// The manifest keys that run code: scripts run on install and define what CI checks run, and pnpm's settings (overrides, patches,
// allowed builds) change what installs and runs.
const RUNS = ['scripts', 'pnpm'];
const parsed = (text: string | null): Manifest | null => {
  if (text === null) return {};
  try {
    // npm and pnpm read a file that starts with a byte order mark.
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Manifest) : null;
  } catch { return null; }
};
// The files among files that change a manifest manifestChanges, reading regular files only, does not see: a base link (tree holds
// [path, read] pairs, as walk takes), which may name a manifest or a folder of one, and a file a base link named package.json opens.
export function linkedManifests(files: string[], tree: Tree): string[] {
  const links = new Set(tree.map(([path]) => fold(path)));
  const { walked, reached } = walk([], isManifest, tree);
  return files.filter((file) => {
    const path = fold(file);
    return links.has(path) || (!isManifest(file) && (reached.some((r) => r === '' || under(path, r)) || walked.some((w) => under(w, path))));
  });
}
// The package.json files among files (a comparison's files) whose scripts or pnpm object differs as parsed JSON between the base and
// the head, as "<path> <keys>", or that do not parse on either side, or are no regular file at the head. read(path) gives each side's
// text, null where that side has no regular file of the path. A renamed file counts by both its paths, its old one gone at the head.
export function manifestChanges(files: ChangedFile[], read: Sides): string[] {
  const checks = new Map<string, boolean>();
  for (const f of files) {
    if (f.previousPath !== null && f.previousPath !== f.path) checks.set(f.previousPath, f.status === 'renamed' || checks.get(f.previousPath) === true);
    checks.set(f.path, f.status === 'removed');
  }
  return [...checks].filter(([path]) => isManifest(path)).flatMap(([path, gone]) => {
    const { base, head } = read(path);
    if (!gone && head === null) return [`${path} is no file at the head`];
    const before = parsed(base), after = parsed(gone ? null : head);
    if (before === null || after === null) return [`${path} does not parse`];
    const changed = RUNS.filter((key) => !isDeepStrictEqual(before[key], after[key]));
    return changed.length ? [`${path} ${changed.join(' and ')}`] : [];
  });
}
// The dependency sections of a package.json, npm's overrides and Yarn's resolutions among them: a name new in one of them, or one whose
// spec moves to a source other than the registry, is a dependency the merge adds.
const DEPENDENCIES = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions'];
// The specs of a manifest's dependency sections by name, every section's, a nested override's by its path (a>b); a spec other than a
// string is unread.
function specs(manifest: Manifest): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (value: object, path: string): void => {
    for (const [name, spec] of Object.entries(value) as [string, unknown][]) {
      const at = path ? `${path}>${name}` : name;
      if (spec !== null && typeof spec === 'object') walk(spec, at);
      else found.set(at, [...(found.get(at) ?? []), typeof spec === 'string' ? spec : '']);
    }
  };
  for (const key of DEPENDENCIES) {
    const section = manifest[key];
    if (section !== null && typeof section === 'object') walk(section, '');
  }
  return found;
}
// A spec's source: the registry for a version, range or tag; else the spec itself (an npm: alias, git, github:, a URL, file:, link:,
// workspace:, an owner/repo shorthand, a tarball or folder by its path), or unread.
const source = (spec: string): string => (spec !== '' && !/[:/\\]/.test(spec) && !/^\.|\.(tgz|tar|tar\.gz)$/i.test(spec) ? 'registry' : spec);
// A package name as npm's registry holds one, which actions.dependencies' lists match.
const PACKAGE = /^(@[a-z0-9._~-]+\/)?[a-z0-9._~-]+$/;
// The package.json files among files (a comparison's files) that add a dependency at the head, each with the names it adds and plain,
// those of them that name a registry package by its name and fetch it from the registry at every spec: a name in a
// dependency section of the head that no dependency section of the base names, or whose spec's source changed to one other than the
// registry. A file gone at the head adds none, and one that does not parse is manifestChanges's; a renamed one is compared with its old
// path's base. read(path) gives each side's text, null where that side has no regular file of the path.
// shortcut: npm manifests only; other ecosystems' manifests (go.mod, Cargo.toml, requirements.txt) add dependencies unnoticed, until a
// reader for each is worth its parser.
export function addedDependencies(files: ChangedFile[], read: Sides): { path: string; names: string[]; plain: string[] }[] {
  return files.filter((f) => f.status !== 'removed' && isManifest(f.path)).flatMap(({ path, previousPath }) => {
    // A renamed manifest adds what its old path's base did not name.
    const [base, head] = [read(previousPath ?? path).base, read(path).head];
    const before = parsed(base), after = parsed(head);
    if (before === null || after === null || head === null) return [];
    const known = specs(before);
    const moved = (spec: string, base: string[]): boolean => source(spec) !== 'registry' && !base.some((b) => source(b) === source(spec));
    const added = [...specs(after)].filter(([name, all]) => !known.has(name) || all.some((spec) => moved(spec, known.get(name) ?? [])));
    const plain = added.filter(([name, all]) => PACKAGE.test(name) && all.every((spec) => source(spec) === 'registry')).map(([name]) => name);
    return added.length ? [{ path, names: added.map(([name]) => name), plain }] : [];
  });
}
