// Watch and limits: what the watcher polls (the owners and repos entries), how much it runs at once and for how long, and the thresholds of the app's Home (app).
import { isAbsolute } from 'node:path';
import { refusal, REPO_NAME } from '@cedarloom/contracts/names';
import { LEVELS, type LogLevel } from '@cedarloom/shared/log';
import { CAPS, type Metric, METRICS, WAIT_HOURS } from '@cedarloom/shared/metrics';
import { entriesIn, entryOf, HOST_OPEN, type Limits, limitsOf, type Mode, modeOf, MODES, ownerOf, type Priority, PRIORITY, SHARED, type Watch as Watched, watchesOwner, watchesRepo, WHOSE_WORK } from '@cedarloom/shared/order';
import { formErrors } from './check.mts';
import { HOURS } from './grade.mts';
import { ownLevels } from './action-rows.mts';
import { ENTRY_KEYS, MACHINE_LIMITS, OWNER_KEYS } from './setting-keys.mts';
import { autonomyErrors, entryAutonomy } from './settings-actions.mts';
import { sandboxSessionWhy, SESSION_FORM } from './settings-session.mts';
import { ABSOLUTE, bool, type Effect, entries, fields, GLOB, inCode, isStrings, keyed, type Layer, type Layers, MIGRATE, named, pattern, ruled, type Schema, shown, type Sources, unknownKeys, whole, wholeRule } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

const CLEANUP_TIME = '03:00';
const LOG_DAYS = 90;
const LOG_LEVEL: LogLevel = 'info';
// The hours a pull request with cl:session and no worker on it stays unchanged, or an issue claim goes without a heartbeat, before the watcher removes the label.
const SESSION_HOURS = 2;
// When the app's Home marks the watcher red (no sign of life for these minutes), a task that gave up red (within these hours)
// and an account amber (within these points of its usage line), and when the app calls a running task stuck (no output for these minutes).
const APP_THRESHOLDS = { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5, stuckMinutes: 30 };
type AppThresholds = typeof APP_THRESHOLDS;
const APP_KEYS = Object.keys(APP_THRESHOLDS) as (keyof AppThresholds)[];
// The most workers maxWorkers may allow, and the clamp of "auto".
export const MAX_WORKERS = 128;
// The most open pull requests a maxOpenPullRequests may allow.
const MAX_OPEN = 1000;
// The default maxNeedsOwner: the watcher's open pull requests with the needs-human label at which no ready issue starts.
const NEEDS_OWNER_MAX = 10;
const RANGE = { hours: [1, 168], logDays: [7, 365], failedHours: [1, 8760], nearPoints: [1, 99], positive: [1, Number.MAX_SAFE_INTEGER] } as const;
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
// A GitHub user or organization login.
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
export type WatchSettings = Watched & {
  // The usage metrics whose caps stop a watcher's job (packages/shared/src/metrics.mts), each switched on or off, waits, the hours of waits
  // after which the watcher sets a job aside (false: never), and progress, whether a worker without progress stalls.
  caps: Record<Metric, boolean> & { waits: number | false; progress: boolean };
  maxWorkers: number | 'auto';
  maxOpenPullRequests: number;
  maxNeedsOwner: number;
  // The host's tokens in any 7 days, weighed by price, at which no new work starts; false: no limit.
  maxTokensPerWeek: number | false;
  // The window a pull request of merge grade medium merges in; false: at any hour.
  mergeHours: string | false;
  sessionHours: number;
  app: AppThresholds;
  priority: Priority | null;
  // The repository's mode, null where no repository is named: what the watcher does there (triggerState).
  workMode: Mode | null;
  // The repository's watcher limits, null where no repository is named.
  limits: Limits | null;
  // owners and repos hold what the watcher reads of the config's entries (ENTRY_KEYS): the owners it polls each repository of, and the
  // repositories with an entry of their own that it polls itself or as one of those owners'.
  watch: { cleanupTime: string; logLevel: LogLevel; logDays: number };
};
export const WATCH_EFFECTS: Record<string, Effect[]> = { mergeHours: ['merging'], path: ['security'], try: ['security'], watched: ['security', 'merging'], workMode: ['security', 'merging'], whoseWork: ['security', 'merging'] };

// The errors of an object at path keyed by owner/repo, each repository once ignoring case as GitHub names do; value checks an entry.
export function repoKeyErrors(repos: unknown, path: string, value: (entry: unknown, at: string, name: string) => string[]): string[] {
  if (!isObject(repos)) return [`${path}: must be an object`];
  const found: string[] = [];
  const seen = new Map<string, string>();
  for (const [name, entry] of entries(repos)) {
    const at = `${path}[${JSON.stringify(shown(name))}]`;
    // An origin's .git suffix is dropped before the lookup, so a key with one would never match.
    if (!REPO_NAME.test(name)) { found.push(`${at}: must name a repository as owner/repo, without .git`); continue; }
    const twin = seen.get(name.toLowerCase());
    if (twin !== undefined) found.push(`${at}: names the same repository as ${path}[${JSON.stringify(twin)}]`);
    seen.set(name.toLowerCase(), name);
    found.push(...value(entry, at, name));
  }
  return found;
}

// The name of an area; shared, in any case, holds the paths outside every area.
const AREA = /^(?![Ss][Hh][Aa][Rr][Ee][Dd]$)[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;
// The errors of a repository entry's areas at path: each area a name and its path globs, as a list or as { paths } with the area's own limits.
function areaErrors(areas: unknown, path: string): string[] {
  if (!isObject(areas)) return [`${path}: must be an object of areas, each a list of path globs`];
  return entries(areas).flatMap(([name, area]) => {
    const at = `${path}[${JSON.stringify(shown(name))}]`;
    if (!AREA.test(name)) return [`${at}: must be a name of 1 to 50 letters, digits, - and _ that starts with a letter or digit, other than ${SHARED}, which holds the paths outside every area`];
    const bad = Array.isArray(area) ? [] : unknownKeys(area, at, ['paths', 'maxWorkers', 'maxOpenPullRequests']);
    if (bad.length) return bad;
    const paths = Array.isArray(area) ? area : (area as Record<string, unknown>)['paths'];
    return [
      ...(isStrings(paths) && (paths as string[]).length && (paths as string[]).every((g) => GLOB.test(g)) ? [] : [`${at}${Array.isArray(area) ? '' : '.paths'}: must be a list of path globs from the repository root, such as apps/web/**, without a leading / or ./, a trailing / or . or .. segments`]),
      ...(isObject(area) ? formErrors('areas', AREA_LIMITS, Object.fromEntries(Object.entries(area).filter(([key]) => key !== 'paths')), at) : []),
    ];
  });
}

// The errors of what the watcher reads (ENTRY_KEYS) of the owners or repos entry at path of the user config doc: its form's (OWNER_ENTRY,
// REPO_ENTRY), and what that cannot state: the levels it may name, its actions, the sandbox its session goes with, its clone's path and its areas.
export function entryErrors(entry: Record<string, unknown>, path: string, key: 'owners' | 'repos', doc: Record<string, unknown>): string[] {
  const read = Object.fromEntries(entries(entry).filter(([k]) => ENTRY_KEYS.includes(k) && (key === 'repos' || OWNER_KEYS.includes(k))));
  const { session, path: clone, areas } = read, box = doc['sandbox'];
  const why = typeof box === 'string' && refusal('sandbox', box) === null && session !== undefined && refusal('session', session) === null ? sandboxSessionWhy(box, String(session)) : null;
  return [
    ...(key === 'owners' ? formErrors('ownerEntry', OWNER_ENTRY, read, path) : formErrors('repoEntry', REPO_ENTRY, read, path)),
    ...autonomyErrors(read['autonomy'], `${path}.autonomy`, 'entry', ownLevels(doc)),
    ...(why ? [`sandbox: ${why}, and ${path}.session is ${shown(String(session))}`] : []),
    ...(clone !== undefined && !(typeof clone === 'string' && isAbsolute(clone)) ? [`${path}.path: must be the absolute path of the repository's clone`] : []),
    ...(areas !== undefined ? areaErrors(areas, `${path}.areas`) : []),
  ];
}

const WINDOW = 'must be false or a window of local time as HH:MM-HH:MM, its start and end different';
// What the form of mergeHours cannot state.
export const mergeHoursErrors = (hours: unknown): string[] => (typeof hours === 'string' && HOURS.test(hours) && hours.slice(0, 5) === hours.slice(6) ? [`mergeHours: ${WINDOW}`] : []);

export function resolveWatch({ user, repo, repoFile }: Layers): { settings: WatchSettings; sources: Sources } {
  const given = (user['watch'] as Partial<WatchSettings['watch']> | undefined) ?? {};
  const set = entriesIn(user);
  const read = <T,>(entry: T) => Object.fromEntries(Object.entries(entry as object).filter(([key]) => ENTRY_KEYS.includes(key))) as T;
  const owners = Object.fromEntries(Object.entries(set.owners).filter(([, entry]) => watchesOwner(entry)).map(([login, entry]) => [login, read(entry)]));
  const repos = Object.fromEntries(Object.entries(set.repos).map(([name, entry]): [string, Watched['repos'][string]] => [name, read(entry)])
    .filter(([name, entry]) => Object.keys(entry).length > 0 && (watchesRepo(entry) || ownerOf({ owners, repos: {} }, name) !== undefined)));
  const hostOpen = (user['maxOpenPullRequests'] as number | undefined) ?? HOST_OPEN;
  // The repository's limits where repo names it: its entry's, else the host's, each the smaller of that and the project config's,
  // so the file only lowers them. A higher project value is not refused: the bound differs from machine to machine.
  const lowered = repoFile?.settings['limits'] as { maxWorkers?: number; maxOpenPullRequests?: number } | undefined;
  const limits = repo ? limitsOf(set, repo, hostOpen).repo : null;
  // A limit names the layer whose value holds: the project config where its value lowers it, else the repository's entry or, for the open
  // pull requests, the user config's top level where one sets it, else default.
  const limitSources = limits && repo ? (['maxWorkers', 'maxOpenPullRequests'] as const).map((key): [string, Layer] => {
    const value = lowered?.[key], own = limits[key];
    if (value !== undefined && (own === 'auto' || value <= own)) {
      limits[key] = value;
      return [`limits.${key}`, 'project'];
    }
    return [`limits.${key}`, entryOf(set, repo)?.[key] !== undefined ? 'local' : key === 'maxOpenPullRequests' && user[key] !== undefined ? 'user' : 'default'];
  }) : [];
  // The sections' keys of these names are the limits above.
  const machineSources = MACHINE_LIMITS.map((key): [string, Layer] => [key, user[key] === undefined ? 'default' : 'user']);
  return {
    settings: {
      caps: { ...Object.fromEntries(METRICS.map((m) => [m, (user['caps'] as Partial<Record<Metric, boolean>> | undefined)?.[m] ?? CAPS[m]])), waits: (user['caps'] as { waits?: number | false } | undefined)?.waits ?? WAIT_HOURS, progress: (user['caps'] as { progress?: boolean } | undefined)?.progress ?? true } as WatchSettings['caps'],
      maxWorkers: (user['maxWorkers'] as number | 'auto' | undefined) ?? 'auto',
      maxOpenPullRequests: hostOpen,
      maxNeedsOwner: (user['maxNeedsOwner'] as number | undefined) ?? NEEDS_OWNER_MAX,
      maxTokensPerWeek: (user['maxTokensPerWeek'] as number | false | undefined) ?? false,
      mergeHours: (user['mergeHours'] as string | false | undefined) ?? false,
      sessionHours: (user['sessionHours'] as number | undefined) ?? SESSION_HOURS,
      app: Object.fromEntries(APP_KEYS.map((key) => [key, (user['app'] as Partial<AppThresholds> | undefined)?.[key] ?? APP_THRESHOLDS[key]])) as AppThresholds,
      priority: (repoFile?.settings['priority'] as Priority | undefined) ?? null,
      workMode: repo ? modeOf(set, repo) : null,
      limits,
      owners,
      repos,
      watch: { cleanupTime: given.cleanupTime ?? CLEANUP_TIME, logLevel: given.logLevel ?? LOG_LEVEL, logDays: given.logDays ?? LOG_DAYS },
    },
    sources: [...limitSources, ...machineSources, ['priority', repoFile?.settings['priority'] === undefined ? 'default' : 'project']],
  };
}

const workersForm = (description: string) => ruled(`must be "auto" or a whole number from 1 to ${MAX_WORKERS}`, { anyOf: [{ const: 'auto' }, whole([1, MAX_WORKERS], 'Workers')], default: 'auto', description });
const weekForm = (where: string) => named('Weekly token limit', ruled('must be false or a whole number of tokens of 1 or more', { anyOf: [{ const: false }, whole(RANGE.positive, 'Tokens')], default: false, description: `The tokens used ${where} in any 7 days, weighed by price, at which no new work starts there; a red default branch and security alerts are still fixed. Off: no limit.` }));
const LIMIT_FORMS = { maxWorkers: named('Most workers at once', workersForm('The most workers the watcher runs at once there. auto: no limit of its own, this machine\'s decides.')), maxOpenPullRequests: named('Most open pull requests', whole([1, MAX_OPEN], 'The most open pull requests there at which the watcher still starts a build; without it, this machine\'s maxOpenPullRequests holds.')) };
const AREA_LIMITS = fields(LIMIT_FORMS, 'The watcher\'s limits of an area.');
// The project config's: numbers alone, as it only lowers a limit.
const LIMITS = fields({ ...LIMIT_FORMS, maxWorkers: named('Most workers at once', whole([1, MAX_WORKERS], 'The most workers the watcher runs at once there.')) }, 'The watcher\'s limits of a repository.');
const OWNER_FORMS: Record<string, Schema> = {
  workMode: named('What the watcher does', ruled(`must be one of ${MODES.join(', ')}; to rewrite the words of an earlier form, with a backup: ${MIGRATE}`, { enum: [...MODES], description: 'Set, the watcher polls it, an owner\'s with each of its repositories. What it does there: off, it is shown, nothing starts or merges, and a running agent finishes its task; maintain, only open pull requests and a red default branch are worked on, merged where the level of autonomy allows it, security alerts fixed only with the trigger alerts, and issues with the refine label refined; active, everything, new issues included. A repository\'s own beats its owner\'s; maintain where neither sets one.' })),
  whoseWork: named('Whose work it takes', { enum: [...WHOSE_WORK], description: 'Whose work the watcher takes there, and your lists show: all, everyone\'s; mine, the issues assigned to its login and the pull requests of its login or its GitHub App; mine-and-shared, also the ready issues assigned to nobody and the work for the whole repository, such as a red default branch. A repository\'s own beats its owner\'s; all where neither sets one.' }),
  priority: named('Start priority', { enum: [...PRIORITY], description: 'Its priority in the watcher\'s start order.' }),
  autonomy: entryAutonomy(),
  session: named('Where sessions run', SESSION_FORM), ...LIMIT_FORMS, maxTokensPerWeek: weekForm('there'),
};
const AREA_PATHS: Schema = { type: 'array', minItems: 1, items: { type: 'string', pattern: GLOB.source }, description: 'Path globs from the repository root, such as apps/web/**.' };
const REPO_FORMS: Record<string, Schema> = {
  path: named('Local clone folder', inCode('the platform says what an absolute path is', pattern(ABSOLUTE, 'The absolute path of the repository\'s clone, which has the watcher poll it too.'))),
  watched: named('Watched', bool('false leaves the repository alone, whatever its owner\'s entry says: the watcher does not poll it, and no list shows it.', true)), ...OWNER_FORMS,
  areas: named('Code areas', inCode('an area is a list or an object, and its text names which', keyed(AREA, { anyOf: [AREA_PATHS, { ...fields({ paths: named('Paths', AREA_PATHS), ...LIMIT_FORMS }, 'An area with limits of its own.'), required: ['paths'] }] }, 'Areas of the repository, each a list of path globs or { paths, maxWorkers, maxOpenPullRequests }.'))),
  try: named('Commands to try a pull request', ruled('must be a list of 1 or more commands, each a list of a program and its arguments', { type: 'array', minItems: 1, items: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 }, description: 'A program and its arguments, run without a shell.' }, description: 'The commands cedarloom try runs a pull request with on this machine, in their order, outside any sandbox; the last one may keep running. {port} becomes a free port, whose page opens once it answers.' })),
};
const OWNER_ENTRY = fields(OWNER_FORMS, 'What the watcher reads of an owner\'s entry.');
const REPO_ENTRY = fields(REPO_FORMS, 'What the watcher reads of a repository\'s entry.');
// The forms of what the watcher reads of an owners and a repos entry, by key.
export const ENTRY_FORMS = { owners: OWNER_FORMS, repos: REPO_FORMS };
// The forms of the parts entryErrors checks one by one.
export const ENTRY_PARTS = { ownerEntry: OWNER_ENTRY, repoEntry: REPO_ENTRY, areas: AREA_LIMITS };
const POSITIVE = 'must be a whole number of 1 or more';

// priority and limits: the project config's, whose published forms are in the schema parts.
const CAP_TITLES: Record<Metric, string> = { tokens: 'Stop at token cap', outputTokens: 'Stop at output cap', minutes: 'Stop at time cap' };
export function watchForms(d: WatchSettings): Record<string, Schema> {
  return {
    caps: named('Usage caps per job', fields({
      ...Object.fromEntries(METRICS.map((m) => [m, named(CAP_TITLES[m], bool(`On stops a job at its ${m} cap.`, d.caps[m]))])),
      waits: named('Longest wait per job', ruled(`must be false or a whole number of hours from ${RANGE.hours[0]} to ${RANGE.hours[1]}`, { anyOf: [{ const: false }, whole(RANGE.hours, 'Hours')], default: d.caps.waits, description: 'The hours of waits after which the watcher sets a job aside; off: never.' })),
      progress: named('Stop stalled workers', bool('On stops a worker that makes no progress.', d.caps.progress)),
    }, 'The usage caps that stop a job.')),
    maxWorkers: named('Most workers at once', workersForm('The most workers the watcher runs at once on this machine.')),
    maxOpenPullRequests: named('Most open pull requests', whole([1, MAX_OPEN], 'The most open pull requests on this machine at which the watcher still starts a build.', d.maxOpenPullRequests)),
    maxNeedsOwner: named('Most waiting on you', whole([1, MAX_OPEN], 'The open pull requests of the watcher\'s workers with the needs-human label at which no ready issue starts.', d.maxNeedsOwner)),
    maxTokensPerWeek: weekForm('on this machine'),
    mergeHours: named('Hours for merging', ruled(WINDOW, { anyOf: [{ const: false }, pattern(HOURS, 'The window, HH:MM-HH:MM.')], default: d.mergeHours, description: 'The daily window of local time, HH:MM-HH:MM, in which a pull request of merge grade medium merges; an end before the start runs across midnight. Off: at any hour.' })),
    sessionHours: named('Hours before releasing claims', whole(RANGE.hours, 'The hours a pull request with cl:session and no worker, or an issue claim without a heartbeat, keeps the label.', d.sessionHours)),
    watch: named('Watcher and its logs', fields({
      cleanupTime: named('Daily cleanup time', ruled('must be a time of day as HH:MM, 00:00 to 23:59', { ...pattern(TIME_OF_DAY, 'The daily cleanup\'s time, HH:MM.'), default: d.watch.cleanupTime })),
      logLevel: named('Log detail', { enum: [...LEVELS], default: d.watch.logLevel, description: 'The watcher\'s log level.' }),
      logDays: named('Days to keep logs', whole(RANGE.logDays, 'The days the watcher keeps its log and task records.', d.watch.logDays)),
    }, 'When the watcher cleans up and how it logs.')),
    app: named('Home page warnings', fields({
      stalePollMinutes: named('Minutes until watcher red', ruled(POSITIVE, whole(RANGE.positive, 'The minutes without a sign of life from the watcher after which Home marks it red.', d.app.stalePollMinutes))),
      failedTaskHours: named('Hours failures stay red', ruled(`${wholeRule(RANGE.failedHours)}, as the watcher keeps its task records for a year at most`, whole(RANGE.failedHours, 'The hours within which Home marks a task that gave up red, a year at most.', d.app.failedTaskHours))),
      usageNearPoints: named('Warn this close to a limit', ruled(`${wholeRule(RANGE.nearPoints)}: from 100 on, every account shows amber at any use`, whole(RANGE.nearPoints, 'The points below its usage line within which Home marks an account amber.', d.app.usageNearPoints))),
      stuckMinutes: named('Minutes until a task is stuck', ruled(POSITIVE, whole(RANGE.positive, 'The minutes without output from its agent after which the app calls a running task stuck.', d.app.stuckMinutes))),
    }, 'The thresholds of the app\'s Home.')),
    priority: named('Start priority', { enum: [...PRIORITY] }),
    limits: named('Watcher limits', LIMITS),
  };
}
