// The layers of a load: the defaults, the user config with its sections and the project config, each read and checked.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameRepo } from '@cedarloom/shared/repository';
import { formErrors } from './check.mts';
import { named, readJson, userFile } from './files.mts';
import type { PointLayer } from './flow.mts';
import { checkedForms } from './forms.mts';
import { originOnce } from './origin.mts';
import { rowRefusals } from './per-class.mts';
import { ENTRY_KEYS, NOT_PROJECT, OFF_ONLY, OWNER_KEYS, PLACED, PROJECT_KEYS, REPO_KEYS, REPO_SETTINGS, USER_KEYS, USER_ONLY } from './setting-keys.mts';
import { ownLevels } from './action-rows.mts';
import { autonomyErrors } from './settings-actions.mts';
import { notifyErrors } from './settings-alerts.mts';
import { branchRuleErrors } from './settings-branch-rules.mts';
import { flowErrors } from './settings-flow.mts';
import { featureErrors, guardRuleErrors, guardToolErrors, knownRules, labelErrors, ownExampleErrors, ownIds } from './settings-guard.mts';
import { ownerPathErrors } from './settings-merge.mts';
import { type Lists, modelServerErrors, refuseUnlisted, serverBuildErrors } from './settings-models.mts';
import { benchErrors } from './settings-monitor.mts';
import { extensionsErrors, issueMapErrors } from './settings-providers.mts';
import { agentsErrors, gradeErrors, type Grades, modelErrors } from './settings-roles.mts';
import { rulesErrors, rulesFolder } from './settings-rules.mts';
import { sandboxErrors } from './settings-session.mts';
import { entryErrors, LOGIN, mergeHoursErrors, repoKeyErrors } from './settings-watch.mts';
import { entries, type Env, type Found, isObject, type Layer, MIGRATE, Refused, shown, unknownKeys, valueAt } from './values.mts';

export const DEFAULTS = fileURLToPath(new URL('models.json', import.meta.url));

// The errors of the keys of section against their forms, where a form is checked (forms.mts).
const formsErrors = (section: Record<string, unknown>, prefix: string, keys: string[], ignored?: string[]): string[] => keys.flatMap((key) => {
  const form = section[key] === undefined ? undefined : checkedForms()[key];
  return form ? formErrors(key, form, section[key], `${prefix}${key}`, { ignored }) : [];
});

// What the forms cannot state: a cloned repository turns none of these switches on.
const switchErrors = (section: Record<string, unknown>, layer: Layer): string[] => (layer === 'project' ? OFF_ONLY : []).filter((key) => valueAt(section, key.split('.')) === true)
  .map((key) => `${key}: a project config may only switch it off; switch it on in the user or local config`);

// The errors of the repo settings in section, their key paths after prefix. In the project config a user-only key is refused;
// ignored takes its unknown keys (unknownKeys). before: the user config's sections before it, whose own guard rules a project config is not checked against.
export function settingErrors(section: Record<string, unknown>, prefix: string, layer: Layer, ignored?: string[], before: Record<string, unknown>[] = []): string[] {
  const refused = layer === 'project' ? NOT_PROJECT.filter((key) => section[key] !== undefined) : [];
  const unfit = formsErrors(ignored ? { ...section, guard: knownRules(section['guard']) } : section, prefix, layer === 'project' ? PROJECT_KEYS : REPO_SETTINGS, ignored);
  return [
    ...featureErrors(section, prefix, layer, ignored),
    ...guardRuleErrors(section['guard'], prefix, layer, ignored, layer === 'project' ? [] : before.flatMap(({ guard }) => ownIds(guard))),
    ...guardToolErrors(section['guard'], prefix, layer),
    ...ownerPathErrors(section, layer),
    ...branchRuleErrors(section['branchRules'], prefix, layer),
    ...(section['flow'] === undefined ? [] : flowErrors(section['flow'], `${prefix}flow`, layer as PointLayer, ignored, before)),
    ...issueMapErrors(section['providers'], prefix),
    ...switchErrors(section, layer),
    ...(layer === 'project' ? [] : labelErrors(section['labels'], prefix)),
    ...benchErrors(section, prefix, layer),
    ...refused.map((key) => `${key}: ${USER_ONLY.includes(key) ? 'user-only, set it in the user config' : ENTRY_KEYS.includes(key) ? 'only the repository\'s entry in repos of the user config may set it' : 'set it in the user or local config'}`),
    // Last, so a key the layer may not set is named as such before what its value lacks.
    ...unfit,
  ];
}

// The error of a config that holds the key merge at places, null for none: left out as an unknown key, one that was off would let the merge
// row start to merge. fix: the command that takes it out and leaves what merges as it was.
const mergeKeyError = (places: string[], fix = MIGRATE): string | null =>
  (places.length ? `${places.join(', ')}: no setting: the row autonomy.actions.merge alone decides what merges by itself; to keep what merges now: ${fix}` : null);
const placedError = (watch: unknown): string | null => {
  const held = isObject(watch) ? PLACED.filter((key) => watch[key] !== undefined).map((key) => `watch.${key}`) : [];
  return held.length ? `${held.join(', ')}: no setting: each project has one place, its entry of owners or repos; to move it there, with a backup and the same settings in force: ${MIGRATE}` : null;
};
// The places of the user config doc that hold it.
const mergeKeys = (doc: Record<string, unknown>): string[] => [
  ...(doc['merge'] === undefined ? [] : ['merge']),
  ...['owners', 'repos'].flatMap((key) => (isObject(doc[key]) ? entries(doc[key]) : []).flatMap(([name, entry]) => (isObject(entry) && entry['merge'] !== undefined ? [`${key}[${JSON.stringify(shown(name))}].merge`] : []))),
];

// The errors of the user config: only its own keys, owners keyed by login and repos keyed by owner/repo.
export function userErrors(given: unknown, rulesIn?: string): string[] {
  if (!isObject(given)) return ['must be a JSON object'];
  const doc = isObject(given['watch']) ? { ...given, watch: Object.fromEntries(Object.entries(given['watch']).filter(([key]) => !PLACED.includes(key))) } : given;
  const errors = [
    ...[placedError(given['watch']), mergeKeyError(mergeKeys(doc))].filter((e) => e !== null),
    ...entries(doc).filter(([k]) => k !== 'merge' && !USER_KEYS.includes(k)).map(([k]) => `${shown(k)}: unknown key, expected one of ${USER_KEYS.join(', ')}`),
    ...(doc['models'] === undefined ? [] : modelErrors(doc['models'], 'models')),
    ...(doc['grades'] === undefined ? [] : gradeErrors(doc['grades'], 'grades')),
    ...(doc['agents'] === undefined ? [] : agentsErrors(doc['agents'], 'agents')),
    ...settingErrors(doc, '', 'user'),
    ...formsErrors(doc, '', USER_KEYS.filter((key) => !REPO_SETTINGS.includes(key))),
    ...(doc['rules'] === undefined ? [] : rulesErrors(doc['rules'], rulesIn)),
    ...mergeHoursErrors(doc['mergeHours']),
    ...sandboxErrors(doc),
    ...autonomyErrors(doc['autonomy'], 'autonomy', 'user', ownLevels(doc)),
    ...modelServerErrors(doc['modelServers']),
    ...serverBuildErrors(doc['models'], 'models', doc['modelServers']),
    ...notifyErrors(doc['notify']),
    ...(doc['owners'] === undefined ? [] : ownerKeyErrors(doc['owners'], (entry, at) => sectionErrors(entry, at, 'owner', doc, [doc]))),
    ...(doc['repos'] === undefined ? [] : repoKeyErrors(doc['repos'], 'repos', (entry, at, name) => sectionErrors(entry, at, 'local', doc, [doc, ownerSection(doc['owners'], name)?.[1]].filter(isObject), rulesIn))),
  ];
  // They read every place a row holds in, so what is around the rows must fit.
  if (!errors.some((e) => /^(autonomy|watch|(owners|repos)\[.*\]\.autonomy)/.test(e))) errors.push(...rowRefusals(doc));
  // An example is tried on a rule that is whole.
  return errors.length ? errors : ownExampleErrors([['', doc], ...['owners', 'repos'].flatMap((key) => (isObject(doc[key]) ? entries(doc[key]).map(([name, entry]): [string, unknown] => [`${key}[${JSON.stringify(shown(name))}].`, entry]) : []))]);
}

// The owners section of a repository's owner with its key, matched without case as GitHub names are.
const ownerSection = (owners: unknown, repo: string | undefined) => (isObject(owners) ? entries(owners).find(([login]) => login.toLowerCase() === repo?.split('/')[0]!.toLowerCase()) : undefined);
// The errors of an owners or repos section of the user config doc at at: a repository section's keys, checked as layer sets them over the sections before it.
function sectionErrors(entry: unknown, at: string, layer: 'owner' | 'local', doc: Record<string, unknown>, before: Record<string, unknown>[], rulesIn?: string): string[] {
  // merge has its own error (mergeKeyError).
  const bad = unknownKeys(isObject(entry) ? Object.fromEntries(entries(entry).filter(([k]) => k !== 'merge')) : entry, at, layer === 'owner' ? OWNER_KEYS : REPO_KEYS);
  if (bad.length || !isObject(entry)) return bad;
  return [...(entry['models'] !== undefined ? modelErrors(entry['models'], `${at}.models`) : []), ...serverBuildErrors(entry['models'], `${at}.models`, doc['modelServers']), ...(entry['rules'] !== undefined ? rulesErrors(entry['rules'], rulesIn).map((e) => `${at}.${e}`) : []), ...settingErrors(entry, `${at}.`, layer, undefined, before), ...entryErrors(entry, at, layer === 'owner' ? 'owners' : 'repos', doc)];
}

// The errors of owners, keyed by a GitHub login, each owner once ignoring case; value checks an entry.
function ownerKeyErrors(owners: unknown, value: (entry: unknown, at: string) => string[]): string[] {
  if (!isObject(owners)) return ['owners: must be an object'];
  const seen = new Map<string, string>();
  return entries(owners).flatMap(([login, entry]) => {
    const at = `owners[${JSON.stringify(shown(login))}]`;
    if (!LOGIN.test(login)) return [`${at}: must name a GitHub user or organization login`];
    const twin = seen.get(login.toLowerCase());
    seen.set(login.toLowerCase(), login);
    return [...(twin === undefined ? [] : [`${at}: names the same owner as owners[${JSON.stringify(twin)}]`]), ...value(entry, at)];
  });
}

// The errors of the project config: user config keys it may not hold, the repo settings and models. The keys this plugin version
// does not know, at any depth, go to ignored by their paths: a newer version's settings, which this one never reads, so they are
// named instead of refusing the file. A user config key the project config may not hold is known and refused. before: settingErrors.
function projectErrors(doc: Record<string, unknown>, ignored: string[], before: Record<string, unknown>[]): string[] {
  for (const [k] of entries(doc)) if (k !== 'merge' && !PROJECT_KEYS.includes(k) && !USER_KEYS.includes(k)) ignored.push(shown(k));
  const userOnly = USER_KEYS.filter((k) => doc[k] !== undefined && !PROJECT_KEYS.includes(k) && !NOT_PROJECT.includes(k)).map((k) => `${k}: user config only, set it there`);
  const held = mergeKeyError(doc['merge'] === undefined ? [] : ['merge'], `${MIGRATE} --scope project`);
  const errors = [...(held === null ? [] : [held]), ...userOnly, ...autonomyErrors(doc['autonomy'], 'autonomy', 'project', [], ignored), ...extensionsErrors(doc['extensions'], ignored), ...settingErrors(doc, '', 'project', ignored, before), ...(doc['models'] === undefined ? [] : modelErrors(doc['models'], 'models', true, ignored))];
  return errors.length ? errors : ownExampleErrors([['', doc]]);
}

// The parsed project config and its ignored keys, or undefined when it does not exist; every refusal is marked as the project config's.
function readProject(path: string, text: string | undefined, before: Record<string, unknown>[]): { doc: Record<string, unknown>; ignored: string[] } | undefined {
  try {
    const doc = readJson(path, text);
    if (doc === undefined) return undefined;
    if (!isObject(doc)) throw new Refused(`${named(path)}: must be a JSON object`);
    const ignored: string[] = [];
    const errors = projectErrors(doc, ignored, before);
    if (errors.length) throw new Refused(errors.map((e) => `${named(path)}: ${e}`).join('\n'));
    return { doc, ignored };
  } catch (error) {
    throw error instanceof Refused ? new Refused(error.message, 'project') : error;
  }
}

// userAt: the file read in place of env's user config, checked as that one. text: the --repository file's text, read already. lists: the agents' model lists read already, which the lookup adds to. origin: the
// repository of the project's origin, read once where a layer needs it (originOnce). lock: the locked settings of the guard, this machine's by default (guard-lock.mts).
export type Lookup = { project?: string | null; repository?: string | undefined; text?: string | undefined; repo?: string | undefined; env?: Env | undefined; userAt?: string | undefined; skipUser?: boolean | undefined; skipProject?: boolean | undefined; listAgents?: boolean | undefined; lists?: Lists | undefined; origin?: (() => string | undefined) | undefined; lock?: string | undefined };

// The layers in order; a file that does not exist is left out, and so are the user config without env, the local section
// without its repository or with skipUser, and the project config without project or repository, or with skipProject.
export function layers({ project, repository: given, text, repo, env, userAt, skipUser, skipProject, listAgents, lists = new Map(), origin = project ? originOnce(project) : () => undefined }: Lookup): Found[] {
  const defaults = readJson(DEFAULTS) as { models: unknown; grades: Grades };
  const found: Found[] = [{ layer: 'default', path: DEFAULTS, at: 'models', models: defaults.models, settings: { grades: defaults.grades } }];
  const user = env && !skipUser ? (userAt ?? userFile(env)) : undefined;
  let userDoc: unknown;
  try {
    userDoc = user ? readJson(user) : undefined;
  } catch (error) {
    throw error instanceof Refused ? new Refused(error.message, 'user') : error;
  }
  if (user && userDoc !== undefined) {
    const errors = userErrors(userDoc, rulesFolder(env!));
    if (errors.length) throw new Refused(errors.map((e) => `${user}: ${e}`).join('\n'), 'user');
    const { models, owners, repos } = userDoc as { models?: unknown; owners?: Record<string, unknown>; repos?: Record<string, unknown> };
    found.push({ layer: 'user', path: user, at: 'models', models: models ?? {}, settings: userDoc as Record<string, unknown> });
    // The owner section of the repository's owner, then its repos section, each matched without case as GitHub names are.
    const sections = (map: Record<string, unknown> | undefined) => Object.keys(map ?? {}).filter((k) => !k.startsWith('//'));
    const ownerNames = sections(owners), names = sections(repos);
    const name = ownerNames.length || names.length ? (repo ?? origin()) : undefined;
    const login = name?.split('/')[0];
    const ownerKey = login && ownerNames.find((k) => k.toLowerCase() === login.toLowerCase());
    if (ownerKey) found.push({ layer: 'owner', path: user, at: `owners[${JSON.stringify(ownerKey)}].models`, models: (owners![ownerKey] as Record<string, unknown>)['models'] ?? {}, settings: owners![ownerKey] as Record<string, unknown> });
    const key = name && names.find((k) => sameRepo(k, name));
    const entry = key ? (repos?.[key] as Record<string, unknown>) : undefined;
    if (key && entry) found.push({ layer: 'local', path: user, at: `repos[${JSON.stringify(key)}].models`, models: entry['models'] ?? {}, settings: entry });
  }
  const projectPath = skipProject ? undefined : (given ?? (project ? join(resolve(project), 'cedarloom.json') : undefined));
  const read = projectPath ? readProject(projectPath, text, found.map(({ settings }) => settings)) : undefined;
  if (projectPath && read) found.push({ layer: 'project', path: named(projectPath), at: 'models', models: read.doc['models'] ?? {}, settings: read.doc, ignored: read.ignored });
  // readProject has checked the project models already.
  const errors = found.flatMap(({ layer, path, at, models }) => (layer === 'project' ? [] : modelErrors(models, at).map((e) => `${path}: ${e}`)));
  if (errors.length) throw new Refused(errors.join('\n'));
  // The reads leave the models unchecked (listAgents unset), as the watcher and the hooks read the loader on every poll and tool call.
  if (listAgents) refuseUnlisted(found, defaults.grades, lists, env ?? {});
  return found;
}
