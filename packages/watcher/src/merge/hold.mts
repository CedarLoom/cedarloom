// What holds a merge for the owner: sensitive and owner-only paths, new dependencies and weakened tests.
import { type Action, type ActionScope, inScope } from '@cedarloom/config/config';
import { CHECK_DEFINITION_NAMES, CHECK_DEFINITIONS, OWNER_ONLY, OWNER_ONLY_NAMES } from '@cedarloom/config/policy';
import { OWNER_KIND_NAMES, OWNER_KINDS, type OwnerKind } from '@cedarloom/contracts/owner-paths';
import type { ComparedFile } from '@cedarloom/contracts/tracker';
import type { NeedsHuman } from '@cedarloom/shared/ranks';
import { TEST_FILE } from '@cedarloom/shared/test-files';
import { linkedManifests, ownerOnly, unsafe } from '../merge-checks.mts';
import type { Release } from './release.mts';

// The files that keep a pull request from merging: the built-in sensitive paths and names of policy.mts (container and lefthook
// files by name, through ownerOnly), the config's sensitivePaths added to them, each followed through the links of the base
// branch's tree ([path, read] pairs), and paths no command could quote.
export const sensitiveFiles = (files: string[], sensitivePaths: string[], tree: [string, () => string][]) =>
  [...new Set([...ownerOnly({ merge: { ownerOnlyPaths: [...OWNER_ONLY, ...sensitivePaths], ownerOnlyNames: OWNER_ONLY_NAMES } }, files, tree), ...unsafe(files)])];

// Each kind of the built-in owner-only list (owner-paths.mts): the level its row reaches (packages/config/src/config.mts levelFor) and the
// config's allow and block paths for it (ownerPaths).
export type OwnerLists = Record<OwnerKind, { level: NeedsHuman; allow: string[]; block: string[] }>;
const listed = (files: string[], tree: [string, () => string][], paths: string[], names: string[] = [], containers = false) =>
  paths.length || names.length || containers ? ownerOnly({ merge: { ownerOnlyPaths: paths, ownerOnlyNames: names, ownerOnlyContainers: containers } }, files, tree) : [];
// The files each kind holds, a kind with none left out: its built-in entries but the allowed ones, and its block paths, each followed
// through the links of the base's tree.
function ownerFiles(owned: OwnerLists, files: string[], tree: [string, () => string][]): [OwnerKind, string[]][] {
  return OWNER_KIND_NAMES.map((kind): [OwnerKind, string[]] => {
    const { paths, names, containers } = OWNER_KINDS[kind];
    // An allow entry names the files at or under it, not a parent of it, and follows no link: either would release files it does not name.
    const allowed = files.filter((f) => owned[kind].allow.some((a) => { const p = a.replace(/\/+$/, ''); return f === p || f.startsWith(`${p}/`); }));
    return [kind, [...new Set([...listed(files, tree, paths, names, containers).filter((f) => !allowed.includes(f)), ...listed(files, tree, owned[kind].block)])]];
  }).filter(([, held]) => held.length);
}
// The files that keep a pull request from merging for the CLI's todo: those of the kinds whose row asks, the config's sensitivePaths and
// paths no command could quote.
export function heldFiles(files: string[], sensitivePaths: string[], owned: OwnerLists, tree: [string, () => string][]): string[] {
  const held = new Set([...ownerFiles(owned, files, tree).filter(([kind]) => owned[kind].level !== 'never').flatMap(([, f]) => f), ...listed(files, tree, sensitivePaths)]);
  return [...new Set([...files.filter((f) => held.has(f)), ...unsafe(files)])];
}

// What a pull request that would merge holds, by the files it lands (a string: why they cannot be judged), the base's links (tree) and the
// package.json files whose scripts or pnpm settings it changes (manifests, merge-checks.mts manifestChanges), which go to the owner at
// every level, as check definitions do, with the base's links and the files a base link named package.json opens:
// owner, the reason it goes to the owner (needs-human), else null; taken, the config's sensitive paths where the sensitivePaths row
// reaches never, the built-in owner-only kinds whose row reaches never (levels.owned, ownerFiles), the weakened tests where the merge
// row does and the dependencies it adds (added, merge-checks.mts addedDependencies) where the dependencies row does and each is in its
// lists' scope (levels.dependencyScope; one no plain registry name gives is not), which it merges past, else null; took, the actions of those it merges past. levels: those rows' levels (packages/config/src/config.mts levelFor). Paths no command
// could quote go to the owner at every level.
// pass: the watcher's own fix of a red default branch whose checks hold every check failing there (decide), which merges past every
// sensitive path but an unquotable one and one that defines the checks (CHECK_DEFINITIONS, CHECK_DEFINITION_NAMES) at every level, named in passed; weakened
// tests hold it as any other. release: a release pull request that actions.release passes, which merges past its provider's version files,
// owner-only otherwise.
export function mergeHold(files: ComparedFile[] | string, tree: [string, () => string][], manifests: string[], sensitivePaths: string[], levels: { sensitive: NeedsHuman; owned: OwnerLists; merge: NeedsHuman; dependencies?: NeedsHuman; dependencyScope?: ActionScope }, pass = false, added: { path: string; names: string[]; plain: string[] }[] = [], release: Release = null): { owner: string | null; taken: string | null; passed: string | null; took: Action[] } {
  if (typeof files === 'string') return { owner: files, taken: null, passed: null, took: [] };
  // A renamed file counts by both its paths; each link is read once.
  // Only a version file the pull request changes in place is lifted: one it renames or removes still holds it.
  const lifted = (f: ComparedFile) => release?.passes === true && f.previousPath === null && f.status !== 'removed' && (release.provider.versions as readonly string[]).includes(f.path);
  const names = files.flatMap((f) => lifted(f) ? [] : f.previousPath === null ? [f.path] : [f.previousPath, f.path]);
  const links = tree.map(([path, read]): [string, () => string] => { let target: string | undefined; return [path, () => (target ??= read())]; });
  const changed = [...manifests, ...linkedManifests(names, links).map((file) => `${file} through a link`)];
  if (changed.length) return { owner: `changed manifests ${changed.join(', ')}`, taken: null, passed: null, took: [] };
  // The built-in list answers by the row of each kind, the config's sensitivePaths by the sensitivePaths row; paths no command could quote, never.
  const kinds = ownerFiles(levels.owned, names, links);
  const config = listed(names, links, sensitivePaths);
  const hits = new Set([...kinds.flatMap(([, held]) => held), ...config, ...unsafe(names)]);
  const sensitive = names.filter((n) => hits.has(n));
  const paths = sensitive.length ? `sensitive paths ${sensitive.join(', ')}` : null;
  const checked = () => [...ownerOnly({ merge: { ownerOnlyPaths: CHECK_DEFINITIONS, ownerOnlyNames: CHECK_DEFINITION_NAMES } }, names, links), ...unsafe(names)];
  if (pass ? checked().length : unsafe(names).length || kinds.some(([kind]) => levels.owned[kind].level !== 'never') || (levels.sensitive !== 'never' && config.length)) return { owner: paths ?? `sensitive paths ${checked().join(', ')}`, taken: null, passed: null, took: [] };
  const passed = pass ? paths : null;
  const weakened = weakenedTests(files);
  const outside = levels.dependencyScope !== undefined && added.some(({ names, plain }) => names.some((name) => !inScope(levels.dependencyScope!, plain.includes(name) ? name : undefined)));
  const held: (readonly [string, NeedsHuman, Action])[] = [
    ...(pass || !config.length ? [] : [[`sensitive paths ${config.join(', ')}`, levels.sensitive, 'sensitivePaths'] as const]),
    ...(pass ? [] : kinds.map(([kind, held]) => [`owner-only paths (${kind}) ${held.join(', ')}`, levels.owned[kind].level, kind] as const)),
    ...(weakened.length ? [[`weakened tests ${weakened.join(', ')}`, levels.merge, 'merge'] as const] : []),
    ...(added.length ? [[`new dependencies ${added.map(({ path, names }) => `${path} ${names.join(', ')}`).join('; ')}`, outside ? 'always' : levels.dependencies ?? 'always', 'dependencies'] as const] : []),
  ];
  const owner = held.find(([, level]) => level !== 'never')?.[0] ?? null;
  return owner === null && held.length ? { owner, taken: held.map(([why]) => why).join('; '), passed, took: held.map(([, , action]) => action) } : { owner, taken: null, passed, took: [] };
}

// How the files of a comparison weaken tests, as "<file> <how>": a test file removed or renamed away, an added line in one with
// .only( or .skip(, one that GitHub shows no patch for (a binary file, say), which no check could read, or one renamed or copied from
// a file that was no test, whose patch shows only the lines the rename changed.
export function weakenedTests(files: ComparedFile[]): string[] {
  const hits = new Set<string>();
  for (const f of files) {
    const gone = f.status === 'removed' ? f.path : f.status === 'renamed' ? f.previousPath : null;
    if (gone !== null && TEST_FILE.test(gone)) hits.add(`${gone} deleted`);
    if (f.status === 'removed' || !TEST_FILE.test(f.path)) continue;
    if (f.patch === null) { hits.add(`${f.path} has no patch on GitHub`); continue; }
    if (f.previousPath !== null && !TEST_FILE.test(f.previousPath)) { hits.add(`${f.path} ${f.status} from ${f.previousPath}`); continue; }
    for (const line of f.patch.split('\n')) if (line.startsWith('+')) for (const [, how] of line.matchAll(/\.(only|skip)\(/g)) hits.add(`${f.path} adds .${how}(`);
  }
  return [...hits];
}
