// The path checks of the watcher's merge (docs/watcher-follow-ups.md#sensitive-paths): which changed files are the owner's, and which no command could quote.

// A path entry covers the file or folder it names and everything below it.
const under = (file, entry) => { const folder = entry.replace(/\/$/, ''); return file === folder || file.startsWith(`${folder}/`); };
// One fold for the path tests: a checkout on macOS or Windows opens .Claude, a long s (U+017F) in place of an s and a decomposed accent as the files the entries name.
const fold = (path) => path.normalize('NFKC').toUpperCase().toLowerCase();
// A file that can define a container by its name alone, in any folder: a container's own commands run on the host.
const CONTAINER = /^(\.env.*|.*(dockerfile|containerfile).*|.*compose.*\.ya?ml)$/;
// lefthook's config and its -local overlay in every format it reads: the hooks it installs run these commands on the host.
const LEFTHOOK = /^\.?lefthook(-local)?\.(ya?ml|toml|jsonc?)$/;
const named = (paths, names) => {
  const entries = paths.map(fold), sequences = names.map((name) => fold(name).split('/'));
  // A name's segments in a row at any depth, or a path that ends partway through them: that file could become a link that sends the lookup elsewhere.
  const holds = (parts) => sequences.some((seq) => parts.some((_, i) => seq.slice(0, parts.length - i).every((segment, j) => parts[i + j] === segment)));
  return (file) => {
    const path = fold(file), parts = path.split('/');
    return entries.some((entry) => under(path, entry)) || holds(parts) || [CONTAINER, LEFTHOOK].some((re) => re.test(parts.at(-1)));
  };
};

// Links a checkout follows on the way to one path before it gives up (Linux's MAXSYMLINKS), and lookups over all sensitive paths before every path counts as reached.
const HOPS = 40;
const STEPS = 100_000;

// What a checkout of a tree looks up to open its sensitive paths: the ownerOnlyPaths entries, the links with a sensitive name, and the links
// under a path reached, to a fixpoint. Each link is followed as the file system does, on its raw text; paths are folded only to compare.
// walked holds every path looked up, a link's own path included, and reached the paths the lookups end at. tree holds [path, read] pairs,
// read() giving the link's target, so only a link on the way costs a read.
function walk(entries, isNamed, tree) {
  const links = new Map();
  for (const [path, read] of tree) {
    let target;
    const key = fold(path);
    links.set(key, [...(links.get(key) ?? []), { path, read: () => (target ??= read()) }]);
  }
  const walked = new Set(), reached = new Set(), seen = new Map();
  let steps = 0;
  // parts is the place so far, above the number of folders the path climbed over the top.
  const go = (parts, rest, hops, above) => {
    // The same place with the same path left leads where it led before, unless more hops are left now.
    const state = `${above}\0${fold(parts.join('/'))}\0${rest.join('/')}`;
    if (seen.get(state) <= hops) return;
    seen.set(state, hops);
    for (let i = 0; i < rest.length; i++) {
      if (++steps > STEPS) { reached.add(''); return; }
      const part = rest[i];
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
  const started = new Set();
  const paths = tree.map(([path]) => [path, fold(path)]);
  let todo = [...entries, ...paths.map(([path]) => path).filter(isNamed)];
  while (todo.length && !reached.has('')) {
    for (const path of todo) if (!started.has(path)) { started.add(path); go([], path.replace(/\/$/, '').split('/'), 0, 0); }
    todo = paths.filter(([path, key]) => !started.has(path) && [...reached].some((r) => under(key, r))).map(([path]) => path);
  }
  return { walked: [...walked], reached: [...reached] };
}

// The files that are the owner's: under a merge.ownerOnlyPaths entry, with a merge.ownerOnlyNames entry's segments in the path, or named like a
// container file or a lefthook config, and, through the links of tree ([path, read] pairs of the base branch), at or under a path such a
// lookup ends at, or at or above a path it looks up: a change there sends the lookup elsewhere.
export function ownerOnly(policy, files, tree) {
  const isNamed = named(policy.merge.ownerOnlyPaths, policy.merge.ownerOnlyNames);
  const { walked, reached } = walk(policy.merge.ownerOnlyPaths, named([], policy.merge.ownerOnlyNames), tree);
  return files.filter((file) => {
    const path = fold(file);
    return isNamed(file) || reached.some((r) => r === '' || under(path, r)) || walked.some((w) => under(w, path));
  });
}
// Paths nobody types into a command: a single quote ends the quotes a path stands in, and a control character or a line break starts another line.
export const unsafe = (files) => files.filter((file) => /['\p{Cc}\p{Zl}\p{Zp}]/u.test(file));
