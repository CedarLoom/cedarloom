// The changes a command makes to a config file: the path of a dotted key and the edit of the parsed file.
import { mergesItself, presetRow } from '@cedarloom/config/action-rows';
import { ENTRY_KEYS, REPO_KEYS } from '@cedarloom/config/setting-keys';
import { entriesIn, entryOf, isLeftAlone, type Mode, ownerOf, watchesOwner, watchesRepo } from '@cedarloom/shared/order';
import { keyOf, mergeRow, type Migration, migrate, NOTHING, section, setMerges } from './config-migrate.mts';
import { type Doc, same } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The config files config set writes, named as the loader names its layers.
export const SCOPES = ['user', 'project', 'owner', 'local'] as const;
export type ConfigScope = (typeof SCOPES)[number];
// config set also writes this machine's limits, host.json in the watcher's state folder.
export const SET_SCOPES = [...SCOPES, 'host'] as const;
export type SetScope = (typeof SET_SCOPES)[number];

// The path of a dotted key. Under repos starts an owner/repo name that keeps its dots, those of its owner too, up to the first key of a
// repository's section (repos.o/site.github.io.stacks is repos, o/site.github.io, stacks), where the guard ends it too (settingPath in the
// plugin's packages/config/src/settings-guard.mts).
export function keyPath(text: string): string[] {
  const parts = text.split('.');
  if (parts[0] !== 'repos') return parts;
  let end = 1;
  while (end < parts.length && !REPO_KEYS.includes(parts[end] ?? '')) end++;
  const name = parts.slice(1, end).join('.');
  return name.includes('/') ? ['repos', name, ...parts.slice(end)] : parts;
}
// A JSON value as written (true, 3, "auto", ["a"], null), else the text itself.
export function valueOf(text: string): unknown {
  try { return JSON.parse(text); } catch { return text; }
}

// The path a removal takes in doc. A repository name under repos that keyPath ran to the end, because no key of a repository's section
// followed it, names that repository's key when doc holds no repository of the whole name but holds one of the name up to a dot, with
// that key: repos.o/r.oldKey removes a key the loader no longer names.
function removal(doc: Doc, key: string[]): string[] {
  const [top, name, ...rest] = key;
  const repos = doc['repos'];
  if (top !== 'repos' || !name || rest.length || !isObject(repos) || Object.keys(repos).some((k) => same(k, name))) return key;
  for (const [repo, entry] of Object.entries(repos)) {
    const last = name.slice(repo.length + 1);
    if (isObject(entry) && same(name.slice(0, repo.length + 1), `${repo}.`) && Object.hasOwn(entry, last)) return ['repos', repo, last];
  }
  return key;
}
// Takes what the watcher reads out of the owners or repos entry of name, and the entry with it where nothing else is left.
function unwatch(doc: Doc, key: 'owners' | 'repos', name: string) {
  const all = section(doc, key), at = keyOf(all, name), entry = all[at];
  if (isObject(entry)) for (const own of ENTRY_KEYS) delete entry[own];
  if (!isObject(entry) || !Object.keys(entry).length) delete all[at];
  if (!Object.keys(all).length) delete doc[key];
}
// Takes repo's own work mode out of its entry, so its owner's holds, and the entry with it where nothing else is left.
function follow(doc: Doc, repo: string) {
  const all = isObject(doc['repos']) ? doc['repos'] : {}, at = keyOf(all, repo), entry = all[at];
  if (!isObject(entry) || !Object.hasOwn(entry, 'workMode')) return;
  if (!watchesOwner(ownerOf(entriesIn(doc), repo)) && entry['path'] === undefined) throw new Error(`${repo}: only its work mode has the watcher poll it, so it cannot follow; to stop watching it: cedarloom watch remove ${repo}`);
  delete entry['workMode'];
  if (!Object.keys(entry).length) delete all[at];
  if (!Object.keys(all).length) delete doc['repos'];
}
const reposOf = (doc: Doc, owner: string) => Object.keys(isObject(doc['repos']) ? doc['repos'] : {}).filter((r) => same(r.split('/')[0] ?? '', owner));
// A copy of the named entries of owners or repos, null for one the file lacks, as watch restore takes them back.
function entriesOf(doc: Doc, key: 'owners' | 'repos', names: string[]): Removed {
  const all = isObject(doc[key]) ? doc[key] : {};
  return { [key]: Object.fromEntries(names.map((name) => [keyOf(all, name), structuredClone(all[keyOf(all, name)] ?? null)])) };
}
function restore(doc: Doc, saved: Removed): Doc {
  // Read before any entry is written: a repository of the owner watched again keeps its newer entry.
  const now = entriesIn(doc);
  for (const key of ['owners', 'repos'] as const) {
    for (const [name, value] of Object.entries(saved[key] ?? {})) {
      if (key === 'repos' && watchesRepo(entryOf(now, name))) continue;
      const all = section(doc, key);
      if (value === null) delete all[keyOf(all, name)];
      else all[keyOf(all, name)] = value;
      if (!Object.keys(all).length) delete doc[key];
    }
  }
  return doc;
}
// Whether the watcher polls target, an owner or a repository, and how to have it do so.
function watchOf(doc: Doc, target: string) {
  const [owner = ''] = target.split('/'), isOwner = owner === target;
  const now = entriesIn(doc), ownerWatched = watchesOwner(ownerOf(now, `${owner}/*`));
  const watched = isOwner ? ownerWatched : watchesRepo(entryOf(now, target)) || (ownerWatched && !isLeftAlone(now, target));
  return { owner, isOwner, ownerWatched, watched, add: `watch it first: cedarloom watch add ${target}` };
}
// The user config after the commands, in order: a change to the parsed file, without checking it (write does).
export function edit(doc: Doc, c: Edit | Edit[]): Doc {
  if (Array.isArray(c)) {
    for (const one of c) edit(doc, one);
    return doc;
  }
  if (c.name === 'config set') {
    const path = c.value === null ? removal(doc, c.key) : c.key;
    let at = doc;
    for (const key of path.slice(0, -1)) at = section(at, key);
    const last = path.at(-1) ?? '';
    if (c.present && !Object.hasOwn(at, last)) throw new Error(`${path.join('.')}: not set in this file, so nothing is written`);
    if (c.value === null) delete at[last];
    else at[last] = c.value;
    return doc;
  }
  if (c.name === 'config migrate') return migrate(doc, c);
  const { owner, isOwner, ownerWatched, watched, add } = watchOf(doc, c.target), key = isOwner ? 'owners' : 'repos';
  const entry = () => { const all = section(doc, key); return section(all, keyOf(all, c.target)); };
  if (c.name === 'watch restore') {
    // Its entry may hold newer settings.
    if (watched) throw new Error(`${c.target}: watched again, so nothing is written`);
    return restore(doc, c.saved);
  }
  if (c.name === 'watch remove') {
    // One that is no object, which the loader refuses, can go too.
    const all = isObject(doc[key]) ? doc[key] : {}, at = keyOf(all, c.target);
    if (!watched && (!Object.hasOwn(all, at) || isObject(all[at]))) throw new Error(`${c.target}: not watched, so nothing is written`);
    c.took = { ...entriesOf(doc, key, [c.target]), ...(isOwner && entriesOf(doc, 'repos', reposOf(doc, owner))) };
    if (!isOwner && ownerWatched) { entry()['watched'] = false; return doc; }
    unwatch(doc, key, c.target);
    // Its repositories' entries are the watcher's as its own is.
    if (isOwner) for (const repo of reposOf(doc, owner)) unwatch(doc, 'repos', repo);
  } else if (c.name === 'merge') {
    if (!watched) throw new Error(`${c.target}: not watched, so nothing merges there; ${add}`);
    // on leaves a row that merges something. Else it takes the level's, and up to medium where that merges nothing.
    if (c.on && mergesItself({ merge: mergeRow(doc, c.target) })) return doc;
    const filled = mergeRow(doc, c.target, true);
    setMerges(entry(), !c.on ? NOTHING : mergesItself({ merge: filled }) ? filled : presetRow('medium'));
  } else if (c.name === 'mode') {
    // Watching something new is watch add's alone, which knows its clone.
    const followers = c.follow ?? [];
    for (const target of [c.target, ...followers]) {
      const of = watchOf(doc, target);
      if (!of.watched) throw new Error(`${target}: not watched, so it has no work mode; ${of.add}`);
    }
    if (c.mode === 'follow') follow(doc, c.target);
    else entry()['workMode'] = c.mode;
    for (const repo of followers) follow(doc, repo);
  } else {
    // Its work mode stays.
    const at = entry();
    delete at['watched'];
    if (c.path !== undefined) at['path'] = c.path;
    if (c.mode !== undefined) at['workMode'] = c.mode;
    else if (isOwner) at['workMode'] ??= 'maintain';
    // Without a clone's path or a watched owner, its work mode alone has the watcher poll it.
    if (!ownerWatched && !isOwner && !watchesRepo(at)) at['workMode'] = 'maintain';
    if (!Object.keys(at).length) unwatch(doc, key, c.target);
  }
  return doc;
}

export type SetKey = { name: 'config set'; scope: SetScope; key: string[]; value: unknown; present?: true };
// What a watch remove took out: the owners and repos entries it changed, as they were.
export type Removed = { owners?: Record<string, unknown>; repos?: Record<string, unknown> };
// took: set by the edit of watch remove, for watch restore to put back.
export type WatchEdit = { name: 'watch add' | 'watch remove'; target: string; path?: string; mode?: Mode; took?: Removed } | { name: 'watch restore'; target: string; saved: Removed };
// present: the key must be set in the scope's file, else nothing is written.
export type Edit = SetKey | WatchEdit | { name: 'mode'; target: string; mode: Mode | 'follow'; follow?: string[] } | { name: 'merge'; on: boolean; target: string } | Migration;
