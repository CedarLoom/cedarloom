// The path checks of the watcher's merge (docs/watcher.md, Sensitive paths): which changed files are the owner's, and which no command could quote.

// A path entry covers the file or folder it names and everything below it.
const under = (file, entry) => { const folder = entry.replace(/\/$/, ''); return file === folder || file.startsWith(`${folder}/`); };
// One fold for the path tests: a checkout on macOS or Windows opens .Claude, a long s (U+017F) in place of an s and a decomposed accent as the files the entries name.
const fold = (path) => path.normalize('NFKC').toUpperCase().toLowerCase();
// A file that can define a container by its name alone, in any folder: a container's own commands run on the host.
const CONTAINER = /^(\.env.*|.*(dockerfile|containerfile).*|.*compose.*\.ya?ml)$/;
// lefthook's config and its -local overlay in every format it reads: the hooks it installs run these commands on the host.
const LEFTHOOK = /^\.?lefthook(-local)?\.(ya?ml|toml|jsonc?)$/;
// codeowners.txt copies CONTAINER and LEFTHOOK as GitHub code owner patterns: change it with them.
const named = (paths, names) => {
  const entries = paths.map(fold), segments = names.map(fold);
  return (file) => {
    const path = fold(file), parts = path.split('/');
    return entries.some((entry) => under(path, entry)) || parts.some((segment) => segments.includes(segment)) || [CONTAINER, LEFTHOOK].some((re) => re.test(parts.at(-1)));
  };
};

// The files that are the owner's: under a merge.ownerOnlyPaths entry, with a merge.ownerOnlyNames entry as a path segment, or named like a container file or a lefthook config.
export const ownerOnly = (policy, files) => files.filter(named(policy.merge.ownerOnlyPaths, policy.merge.ownerOnlyNames));
// Paths nobody types into a command: a single quote ends the quotes a path stands in, and a control character or a line break starts another line.
export const unsafe = (files) => files.filter((file) => /['\p{Cc}\p{Zl}\p{Zp}]/u.test(file));
