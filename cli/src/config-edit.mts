// The changes a command makes to a config file: the path of a dotted key and the edit of the parsed file.
import { type AnswerRow, contextsOf, mergedRow, mergesItself, type Overrides, presetRow, settingOf } from '@cedarloom/config/action-rows';
import { REPO_KEYS } from '@cedarloom/config/setting-keys';
import { actionsOf, autonomyOf, entryOf, type Mode, type Watch } from '@cedarloom/shared/order';
import { RISKS } from '@cedarloom/shared/ranks';
import { type Doc, isObject, same } from './values.mts';

// The keys of a repository's watch entry, under watch.repos or an owner's watch.owners.<login>.repos, as the loader takes them (WATCH_REPO in the plugin's packages/config/src/settings-watch.mts).
const WATCH_KEYS = ['path', 'priority', 'autonomy', 'workMode', 'whoseWork', 'session', 'maxWorkers', 'maxOpenPullRequests', 'maxTokensPerWeek', 'areas'];

// The config files config set writes, named as the loader names its layers.
export const SCOPES = ['user', 'project', 'owner', 'local'] as const;
export type ConfigScope = (typeof SCOPES)[number];
// config set also writes this machine's limits, host.json in the watcher's state folder.
export const SET_SCOPES = [...SCOPES, 'host'] as const;
export type SetScope = (typeof SET_SCOPES)[number];

// The path of a dotted key. Under repos, watch.repos or watch.owners.<login>.repos starts an owner/repo name that keeps its dots, those
// of its owner too, up to the first key of a repository's section under repos (repos.o/site.github.io.stacks is repos, o/site.github.io,
// stacks), where the guard ends it too (settingPath in the plugin's packages/config/src/settings-guard.mts). Under the others it runs to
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
// The merge row the user config doc gives repo, <login>/* for an owner's other repositories; without repo, every other one. levelAlone: its level's row, without the rows set over it.
function mergeRow(doc: Doc, repo?: string, levelAlone = false): AnswerRow {
  const { level = 'none', levels = {}, actions } = settingOf(doc);
  const watch: Watch = { owners: {}, repos: {}, ...(isObject(doc['watch']) ? doc['watch'] : {}) };
  const rows = levelAlone ? [] : [actions, ...(repo === undefined ? [] : actionsOf(watch, repo) as (Overrides | undefined)[])];
  return mergedRow((repo === undefined ? undefined : autonomyOf(watch, repo)) ?? level, levels, rows, 'merge');
}
const setMerges = (entry: Doc, row: AnswerRow) => { section(section(entry, 'autonomy'), 'actions')['merge'] = RISKS.every((r) => row[r] === row.low) ? row.low : row; };
const NOTHING = presetRow('none');
const entriesOf = (at: unknown, key: string) => Object.entries(isObject(at) && isObject(at[key]) ? at[key] : {}).filter((e): e is [string, Doc] => isObject(e[1]));
// The sections of a config file that hold the key merge, which the loader refuses.
const mergeKeys = (doc: Doc): Doc[] => [doc, ...['owners', 'repos'].flatMap((key) => entriesOf(doc, key).map(([, s]) => s))].filter((s) => s['merge'] !== undefined);
// Whether the user config doc, without that key, lets the watcher merge anything by itself, anywhere.
export const mergesSomewhere = (doc: Doc): boolean => !mergeKeys(doc).length && contextsOf(doc).some(([level, layers]) => mergesItself({ merge: mergedRow(level, settingOf(doc).levels ?? {}, layers.map(([, l]) => l), 'merge') }));
// Takes the key merge out of a config file and sets the merge rows that leave what merges as it was. The key let the watcher merge
// where the user config set it true for the repository, its owner or all, and no file set it false. unset: a file without it is one
// under which nothing merges, as the installed plugin still reads the key.
function keepMerges(doc: Doc, scope: 'user' | 'project', unset: boolean): Doc {
  const holders = mergeKeys(doc);
  if (!holders.length && !unset) throw new Error('holds no key merge, so nothing is written');
  const before = structuredClone(doc);
  for (const s of holders) delete s['merge'];
  if (scope === 'project') {
    // true alone let nothing merge there and held nothing either.
    if (before['merge'] !== true) setMerges(doc, NOTHING);
    return doc;
  }
  // Sets the row of entry, repo's, where the ones above it, set before, do not leave what merged there.
  const keep = (repo: string | undefined, entry: () => Doc | null) => {
    const named = (key: string, name: string | undefined) => entriesOf(before, key).find(([k]) => name !== undefined && same(k, name))?.[1];
    const set = [before, named('owners', repo?.split('/')[0]), named('repos', repo)].map((s) => s?.['merge']).filter((v) => v !== undefined);
    const row = set.includes(true) && set.every((v) => v === true) ? mergeRow(before, repo) : NOTHING, now = mergeRow(doc, repo);
    // Off everywhere, or by a key of its own, stays so whatever level comes later.
    const isOff = row === NOTHING && (repo === undefined || (repo.endsWith('/*') ? named('owners', repo.split('/')[0]) : named('repos', repo))?.['merge'] === false);
    if (!isOff && RISKS.every((r) => row[r] === now[r])) return;
    const at = entry();
    if (at) setMerges(at, row);
    else if (row === NOTHING) console.error(`warning: ${repo} is not watched, so no row keeps its merges off: once you watch it, run cedarloom merge off ${repo}`);
  };
  keep(undefined, () => doc);
  for (const [login, owner] of entriesOf(doc['watch'], 'owners')) {
    keep(`${login}/*`, () => owner);
    const own = entriesOf(owner, 'repos').map(([repo]) => repo);
    const alone = entriesOf(before, 'repos').map(([repo]) => repo).filter((repo) => same(repo.split('/')[0] ?? '', login) && !own.some((o) => same(o, repo)));
    for (const repo of [...own, ...alone]) keep(repo, () => section(section(owner, 'repos'), repo));
  }
  for (const [repo, entry] of entriesOf(doc['watch'], 'repos')) keep(repo, () => entry);
  const watch: Watch = { owners: {}, repos: {}, ...(isObject(doc['watch']) ? doc['watch'] : {}) };
  for (const [repo] of entriesOf(before, 'repos')) if (!entryOf(watch, repo)) keep(repo, () => null);
  return doc;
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
    // The refused key goes in the same write as its replacement: between two, the watcher would take everyone's work.
    if (path[0] === 'watch' && last === 'whoseWork' && c.value !== null) delete at['onlyMine'];
    return doc;
  }
  if (c.name === 'merge keep') return keepMerges(doc, c.scope, c.unset);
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
  if (c.name === 'merge') {
    if (!watched && !Object.hasOwn(repos, at)) throw new Error(`${c.target}: not watched, so nothing merges there; watch it first: cedarloom watch add ${c.target} <path of its clone>`);
    // on leaves a row that merges something. Else it takes the level's, and up to medium where that merges nothing.
    if (c.on && mergesItself({ merge: mergeRow(doc, c.target) })) return doc;
    const filled = mergeRow(doc, c.target, true);
    setMerges(section(section(holder, 'repos'), at), !c.on ? NOTHING : mergesItself({ merge: filled }) ? filled : presetRow('medium'));
  } else if (c.name === 'mode') {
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
export type Edit = SetKey | WatchEdit | { name: 'mode'; target: string; mode: Mode } | { name: 'merge'; on: boolean; target: string } | { name: 'merge keep'; scope: 'user' | 'project'; unset: boolean };
