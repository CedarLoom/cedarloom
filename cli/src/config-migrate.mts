// cedarloom config migrate: rewrites a config of an earlier form, the one exception to this repository's rule against migrations. A project's
// settings lay in two trees, repos and owners, and again under watch; the key merge stood beside the row autonomy.actions.merge; host.json
// held a maxWorkers of its own; and the work modes had other words (EARLIER_MODES). The settings in force stay as they were.
import { type AnswerRow, contextsOf, mergedRow, mergesItself, type Overrides, presetRow, settingOf, upToOf } from '@cedarloom/config/action-rows';
import { rowRefusals } from '@cedarloom/config/per-class';
import { OFF_ONLY, PLACED } from '@cedarloom/config/setting-keys';
import { actionsOf, autonomyOf, entriesIn, entryOf, type Mode, modeOf, ownerOf, watchesOwner, watchesRepo } from '@cedarloom/shared/order';
import { RISKS } from '@cedarloom/shared/ranks';
import { type Doc, same } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// byRow: whether the version whose watcher reads doc decides by the row alone what merges by itself; undefined where that is not known. maxWorkers:
// host.json's, which the user config takes where it sets no number.
export type Migration = { name: 'config migrate'; scope: 'user' | 'project'; byRow?: boolean | undefined; maxWorkers?: number };

// The object at key in doc, made when missing.
export function section(doc: Doc, key: string): Doc {
  const found = doc[key] ?? (doc[key] = {});
  if (!isObject(found)) throw new Error(`${key} is no object`);
  return found;
}
// The key of repo in a section keyed by owner/repo, as it is written there, or repo.
export const keyOf = (doc: Doc, repo: string) => Object.keys(doc).find((k) => same(k, repo)) ?? repo;

// The merge row the user config doc gives repo, <login>/* for an owner's other repositories; without repo, every other one. levelAlone: its level's row, without the rows set over it.
export function mergeRow(doc: Doc, repo?: string, levelAlone = false): AnswerRow {
  const { level = 'none', levels = {}, actions } = settingOf(doc);
  const watch = entriesIn(doc);
  const rows = levelAlone ? [] : [actions, ...(repo === undefined ? [] : actionsOf(watch, repo) as (Overrides | undefined)[])];
  return mergedRow((repo === undefined ? undefined : autonomyOf(watch, repo)) ?? level, levels, rows, 'merge');
}
export const setMerges = (entry: Doc, row: AnswerRow) => { section(section(entry, 'autonomy'), 'actions')['merge'] = upToOf('merge', row); };
export const NOTHING = presetRow('none');
const entriesOf = (at: unknown, key: string) => Object.entries(isObject(at) && isObject(at[key]) ? at[key] : {}).filter((e): e is [string, Doc] => !e[0].startsWith('//') && isObject(e[1]));
// The sections of a config file that hold the key merge, which the loader refuses.
const mergeKeys = (doc: Doc): Doc[] => [doc, ...['owners', 'repos'].flatMap((key) => entriesOf(doc, key).map(([, s]) => s))].filter((s) => s['merge'] !== undefined);
// Whether the user config doc lets the watcher merge anything by itself, anywhere.
const mergesSomewhere = (doc: Doc): boolean => contextsOf(doc).some(([level, layers]) => mergesItself({ merge: mergedRow(level, settingOf(doc).levels ?? {}, layers.map(([, l]) => l), 'merge') }));
// Takes the key merge out of the user config doc and sets the merge rows that leave what merges as it was. The key let the watcher merge
// where the user config set it true for the repository, its owner or all, and no file set it false; without it nothing merged.
function keepMerges(doc: Doc) {
  const before = structuredClone(doc);
  for (const s of mergeKeys(doc)) delete s['merge'];
  const keyIn = (key: string, name: string | undefined) => entriesOf(before, key).find(([k]) => name !== undefined && same(k, name))?.[1]['merge'];
  // Sets the row of entry, repo's, where the ones above it, set before, do not leave what merged there.
  const keep = (entry: Doc, repo?: string) => {
    const [ofOwner, ofRepo] = [keyIn('owners', repo?.split('/')[0]), keyIn('repos', repo)];
    const set = [before['merge'], ofOwner, ofRepo].filter((v) => v !== undefined);
    const row = set.includes(true) && set.every((v) => v === true) ? mergeRow(before, repo) : NOTHING, now = mergeRow(doc, repo);
    // Off everywhere, or by a key of its own, stays so whatever level comes later.
    const isOff = row === NOTHING && (repo === undefined || (repo.endsWith('/*') ? ofOwner : ofRepo) === false);
    if (isOff || RISKS.some((r) => row[r] !== now[r])) setMerges(entry, row);
  };
  keep(doc);
  for (const [login, owner] of entriesOf(doc, 'owners')) keep(owner, `${login}/*`);
  for (const [repo, entry] of entriesOf(doc, 'repos')) keep(entry, repo);
}

// The work modes by their earlier words.
const EARLIER_MODES = new Map<unknown, Mode>([['watch', 'off'], ['fix', 'maintain'], ['build', 'active']]);
const reword = (entry: Doc) => { entry['workMode'] = EARLIER_MODES.get(entry['workMode']) ?? entry['workMode']; };
// The entries of owners and repos in the user config doc whose work mode has an earlier word.
const earlierModes = (doc: Doc): Doc[] => ['owners', 'repos'].flatMap((key) => entriesOf(doc, key).map(([, entry]) => entry)).filter((entry) => EARLIER_MODES.has(entry['workMode']));

const isPlaced = (doc: Doc) => isObject(doc['watch']) && PLACED.some((key) => (doc['watch'] as Doc)[key] !== undefined);
// Moves the entries of watch.owners and watch.repos into owners and repos, each with the settings the entry of that name holds there already.
function place(doc: Doc) {
  const watch = section(doc, 'watch');
  // A comment key taken in both stays in both texts.
  const put = (into: Doc, from: Doc, at: string) => {
    for (const [key, value] of Object.entries(from)) {
      let name = key;
      while (name.startsWith('//') && Object.hasOwn(into, name) && into[name] !== value) name += ' (watch)';
      if (Object.hasOwn(into, name) && JSON.stringify(into[name]) !== JSON.stringify(value)) throw new Error(`${at}.${key} is set here and under watch: remove one of them first`);
      into[name] = value;
    }
  };
  const move = (key: 'owners' | 'repos', from: Doc, change: (entry: Doc, name: string) => void) => {
    for (const [name, given] of Object.entries(from)) {
      const all = section(doc, key);
      if (name.startsWith('//')) { put(all, { [name]: given }, key); continue; }
      if (!isObject(given)) throw new Error(`watch: the entry ${name} is no object`);
      const { onlyMine, enabled, repos: _, ...entry } = given;
      if (onlyMine !== undefined) entry['whoseWork'] = onlyMine === false ? 'all' : 'mine';
      if (enabled === false) entry['workMode'] = 'off';
      if (entry['workMode'] !== undefined) reword(entry);
      change(entry, name);
      // The name as watch holds it, which the watcher's own records name it by.
      const held = keyOf(all, name);
      if (held !== name) { all[name] = all[held]; delete all[held]; }
      put(section(all, name), entry, `${key}.${name}`);
    }
  };
  const isNamed = (entry: Doc) => entry['workMode'] !== undefined || entry['path'] !== undefined;
  const owners = isObject(watch['owners']) ? watch['owners'] : {};
  // An entry alone had its owner watched, in the mode maintain without one.
  move('owners', owners, (entry) => { entry['workMode'] ??= 'maintain'; });
  for (const [login, owner] of Object.entries(owners)) {
    if (!isObject(owner) || !isObject(owner['repos'])) continue;
    // Its entry alone had a repository polled, one that the owner's listing leaves out too, in the owner's mode without its own; one
    // switched on under a switched-off owner in the mode maintain.
    move('repos', owner['repos'], (entry, repo) => {
      const isOn = owner['enabled'] === false && (owner['repos'] as Record<string, Doc>)[repo]?.['enabled'] === true;
      if (isOn) entry['workMode'] ??= 'maintain';
      if (!isNamed(entry)) entry['workMode'] = modeOf(entriesIn(doc), `${login}/*`);
    });
  }
  if (isObject(watch['repos'])) move('repos', watch['repos'], (entry) => { if (!isNamed(entry)) entry['workMode'] = 'maintain'; });
  // One the watcher does not read stays so.
  for (const repo of Array.isArray(watch['paused']) ? watch['paused'].filter((r): r is string => typeof r === 'string' && r.includes('/')) : []) {
    const now = entriesIn(doc), repos = section(doc, 'repos');
    if (watchesOwner(ownerOf(now, repo)) || watchesRepo(entryOf(now, repo))) section(repos, keyOf(repos, repo))['workMode'] = 'off';
  }
  for (const key of PLACED) delete watch[key];
  for (const key of ['watch', 'repos']) if (isObject(doc[key]) && !Object.keys(doc[key]).length) delete doc[key];
}

// Takes out each switch turned on below a layer that turns it off: with the earlier forms off won in every layer, now the nearest layer does.
function keepOff(doc: Doc) {
  const valueAt = (at: Doc, keys: string[]) => keys.reduce<unknown>((value, k) => (isObject(value) ? value[k] : undefined), at);
  const owners = entriesOf(doc, 'owners');
  const drop = (entry: Doc, above: Doc[]) => {
    for (const key of OFF_ONLY) {
      const keys = key.split('.');
      if (valueAt(entry, keys) === true && above.some((at) => valueAt(at, keys) === false)) delete keys.slice(0, -1).reduce(section, entry)[keys.at(-1)!];
    }
  };
  // Before the owners', whose own switches count here as they were.
  for (const [repo, entry] of entriesOf(doc, 'repos')) drop(entry, [doc, ...owners.filter(([login]) => same(login, repo.split('/')[0]!)).map(([, owner]) => owner)]);
  for (const [, owner] of owners) drop(owner, [doc]);
}

// Whether the user config doc is of an earlier form (Migration byRow).
export function isEarlier(doc: Doc, byRow?: boolean): boolean {
  return isPlaced(doc) || mergeKeys(doc).length > 0 || earlierModes(doc).length > 0 || (byRow === false && mergesSomewhere(doc));
}
// The config file doc in today's form, changed in place.
export function migrate(doc: Doc, { scope, byRow, maxWorkers }: Migration): Doc {
  if (scope === 'project') {
    if (doc['merge'] === undefined) throw new Error('holds no setting of an earlier form, so nothing is written');
    // true alone let nothing merge there and held nothing either.
    if (doc['merge'] !== true) setMerges(doc, NOTHING);
    delete doc['merge'];
    return doc;
  }
  earlierModes(doc).forEach(reword);
  const placed = isPlaced(doc), byKey = mergeKeys(doc).length > 0;
  if (placed) place(doc);
  // mergeRow does not read a row that answers per class, so keepMerges could loosen it.
  const perClass = rowRefusals(doc);
  if (perClass.length) throw new Error(perClass.join('\n'));
  // Each released version that read watch.owners and watch.repos merged nothing by itself without the key merge.
  const held = !byKey && (byRow === false || (byRow === undefined && placed)) && mergesSomewhere(doc);
  if (byKey || held) keepMerges(doc);
  keepOff(doc);
  if (maxWorkers !== undefined && typeof doc['maxWorkers'] !== 'number') doc['maxWorkers'] = maxWorkers;
  return doc;
}
