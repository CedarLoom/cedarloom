// The changes a command makes to a config file: the path of a dotted key and the edit of the parsed file.
import { REPO_KEYS } from '@cedarloom/config/setting-keys';
import type { Mode } from '@cedarloom/shared/order';
import { type Doc, isObject, same } from './values.mts';

// The keys of a repository's watch entry, under watch.repos or an owner's watch.owners.<login>.repos, as the loader takes them (WATCH_REPO in the plugin's packages/config/src/settings-watch.mts).
const WATCH_KEYS = ['path', 'priority', 'autonomy', 'workMode', 'onlyMine', 'session', 'maxWorkers', 'maxOpenPullRequests', 'maxTokensPerWeek', 'areas'];

// The config files config set writes, named as the loader names its layers.
export const SCOPES = ['user', 'project', 'owner', 'local'] as const;
export type ConfigScope = (typeof SCOPES)[number];
// config set also writes this machine's limits, host.json in the watcher's state folder.
export const SET_SCOPES = [...SCOPES, 'host'] as const;
export type SetScope = (typeof SET_SCOPES)[number];

// The path of a dotted key. Under repos, watch.repos or watch.owners.<login>.repos starts an owner/repo name that keeps its dots, those
// of its owner too, up to the first key of a repository's section under repos (repos.o/site.github.io.merge is repos, o/site.github.io,
// merge), where the guard ends it too (settingPath in the plugin's packages/config/src/settings-guard.mts). Under the others it runs to
// the last segment, which names a key of its watch entry when it is one: an entry's keys but autonomy are set whole (areas too), and an
// earlier segment is part of the name (watch.repos.o/site.priority.io.path).
export function keyPath(text: string): string[] {
  const parts = text.split('.');
  const at = parts[0] === 'repos' ? 1 : parts[0] !== 'watch' ? -1 : parts[1] === 'repos' ? 2 : parts[1] === 'owners' && parts[3] === 'repos' ? 4 : -1;
  if (at < 0) return parts;
  let end = at;
  if (at === 1) while (end < parts.length && !REPO_KEYS.includes(parts[end] ?? '')) end++;
  else {
    // Only one of its own keys after it makes a segment the entry's autonomy, not part of the name (watch.repos.o/x.autonomy.io).
    const autonomy = parts.findLastIndex((p, i) => p === 'autonomy' && ['level', 'levels', 'actions'].includes(parts[i + 1] ?? ''));
    end = parts.length > at + 1 && WATCH_KEYS.includes(parts.at(-1) ?? '') ? parts.length - 1 : autonomy > at ? autonomy : parts.length;
  }
  const name = parts.slice(at, end).join('.');
  return name.includes('/') ? [...parts.slice(0, at), name, ...parts.slice(end)] : parts;
}
// A JSON value as written (true, 3, "auto", ["a"], null), else the text itself.
export function valueOf(text: string): unknown {
  try { return JSON.parse(text); } catch { return text; }
}

// The object at key in doc, made when missing.
function section(doc: Doc, key: string): Doc {
  const found = doc[key] ?? (doc[key] = {});
  if (!isObject(found)) throw new Error(`${key} is no object`);
  return found;
}
// The key of repo in a section keyed by owner/repo, as it is written there, or repo.
export const keyOf = (doc: Doc, repo: string) => Object.keys(doc).find((k) => same(k, repo)) ?? repo;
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
  if (c.name === 'merge') {
    const repos = section(doc, 'repos');
    section(repos, keyOf(repos, c.repo))['merge'] = c.on;
    return doc;
  }
  const watch = section(doc, 'watch');
  const [owner = '', name] = c.target.split('/');
  const owners = section(watch, 'owners');
  const login = keyOf(owners, owner);
  const watched = Object.hasOwn(owners, login);
  const unwatched = new Error(`${c.target}: not watched, so nothing is written`);
  // Without reading its value, so one the loader refuses can go.
  if (c.name === 'watch remove' && name === undefined) {
    if (!watched) throw unwatched;
    delete owners[login];
    return doc;
  }
  // Read without making it: a removal leaves no empty section behind.
  const reposOf = (doc: Doc) => (isObject(doc['repos']) ? doc['repos'] : {});
  // A watched owner's repository has its entry under that owner, any other one in watch.repos.
  const holder = watched ? section(owners, login) : watch;
  const repos = reposOf(holder), at = keyOf(repos, c.target);
  if (c.name === 'mode') {
    // Watching something new is watch add's alone, which knows its clone.
    if (!watched && (name === undefined || !Object.hasOwn(repos, at))) throw new Error(`${c.target}: not watched, so it has no work mode; watch it first: cedarloom watch add ${name === undefined ? c.target : `${c.target} <path of its clone>`}`);
    (name === undefined ? holder : section(section(holder, 'repos'), at))['workMode'] = c.mode;
  } else if (name === undefined && c.name === 'watch add') {
    // One place per repository: the owner's entries in watch.repos move under it.
    const entry = section(owners, login), alone = reposOf(watch);
    if (entry['workMode'] === 'off') delete entry['workMode'];
    for (const r of Object.keys(alone).filter((r) => same(r.split('/')[0] ?? '', owner))) {
      section(entry, 'repos')[r] = alone[r];
      delete alone[r];
      if (!Object.keys(alone).length) delete watch['repos'];
    }
  } else if (c.name === 'watch add') {
    // Its mode off goes, any other one stays; under an owner of work mode off it gets its own.
    const entry: Doc = { ...(isObject(repos[at]) ? repos[at] : {}), ...(c.path === undefined ? {} : { path: c.path }) };
    if (entry['workMode'] === 'off') delete entry['workMode'];
    if (watched && holder['workMode'] === 'off') entry['workMode'] ??= 'fix';
    if (Object.keys(entry).length) section(holder, 'repos')[at] = entry;
    else if (!watched) throw new Error(`${c.target}: give the path of its clone, or watch its owner: cedarloom watch add ${owner}`);
    else delete repos[at];
  } else if (watched) section(section(holder, 'repos'), at)['workMode'] = 'off';
  else if (!Object.hasOwn(repos, at)) throw unwatched;
  else delete repos[at];
  return doc;
}

export type SetKey = { name: 'config set'; scope: SetScope; key: string[]; value: unknown; present?: true };
export type WatchEdit = { name: 'watch add' | 'watch remove'; target: string; path?: string };
// present: the key must be set in the scope's file, else nothing is written.
export type Edit = SetKey | WatchEdit | { name: 'mode'; target: string; mode: Mode } | { name: 'merge'; on: boolean; repo: string };
