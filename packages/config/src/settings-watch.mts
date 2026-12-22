// Watch and limits: what the watcher polls (watch), how much it runs at once and for how long, and the thresholds of the app's Home (app).
import { isAbsolute } from 'node:path';
import { refusal, REPO_NAME } from '@cedarloom/contracts/names';
import { LEVELS, type LogLevel } from '@cedarloom/shared/log';
import { CAPS, type Metric, METRICS, WAIT_HOURS } from '@cedarloom/shared/metrics';
import { HOST_OPEN, type Limits, limitsOf, type Priority, PRIORITY, SHARED, type Watch as Watched } from '@cedarloom/shared/order';
import { REPO_LEVELS } from '@cedarloom/shared/ranks';
import { HOURS, MERGE_HOURS } from './grade.mts';
import { actionsErrors, actionsForm, askErrors } from './settings-actions.mts';
import { sandboxSessionWhy, SESSION_FORM } from './settings-session.mts';
import { ABSOLUTE, bool, type Effect, entries, fields, GLOB, isObject, isStrings, isWhole, keyed, type Layer, type Layers, once, oneOf, pattern, REPOSITORY, type Schema, shown, type Sources, unknownKeys, whole, wholeRule } from './values.mts';

const CLEANUP_TIME = '03:00';
const LOG_DAYS = 90;
const LOG_LEVEL: LogLevel = 'info';
// The hours a scheduled run of the watcher runs before the watcher stops it.
const SCHEDULE_HOURS = 8;
// The hours a pull request with cl:session and no worker on it stays unchanged, or an issue claim goes without a heartbeat, before the watcher removes the label.
const SESSION_HOURS = 2;
// When the app's Home marks the watcher's last poll red (older than these minutes), a task that gave up red (within these hours)
// and an account amber (within these points of its usage line).
const APP_THRESHOLDS = { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5 };
type AppThresholds = typeof APP_THRESHOLDS;
const APP_KEYS = Object.keys(APP_THRESHOLDS) as (keyof AppThresholds)[];
// The most workers maxWorkers may allow: HARD_MAX of packages/watcher/src/capacity.mts.
const MAX_WORKERS = 64;
// The most open pull requests a maxOpenPullRequests may allow.
const MAX_OPEN = 1000;
// The default maxNeedsOwner: the watcher's open pull requests with the needs-human label at which no ready issue starts.
const NEEDS_OWNER_MAX = 10;
const RANGE = { hours: [1, 168], logDays: [7, 365], positive: [1, Number.MAX_SAFE_INTEGER] } as const;
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
// A GitHub user or organization login.
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
type Watch = Watched & { paused: string[]; cleanupTime: string; logLevel: LogLevel; logDays: number };
export type WatchSettings = {
  // The usage metrics whose caps stop a watcher's job (packages/shared/src/metrics.mts), each switched on or off, waits, the hours of waits
  // after which the watcher sets a job aside (false: never), and progress, whether a worker without progress stalls.
  caps: Record<Metric, boolean> & { waits: number | false; progress: boolean };
  maxWorkers: number | 'auto';
  maxOpenPullRequests: number;
  maxNeedsOwner: number;
  mergeHours: string;
  scheduleHours: number;
  sessionHours: number;
  app: AppThresholds;
  priority: Priority | null;
  // The repository's watcher limits, null where no repository is named.
  limits: Limits | null;
  watch: Watch;
};
export const WATCH_EFFECTS: Record<string, Effect[]> = { mergeHours: ['merging'], watch: ['security', 'merging'] };

// The errors of an object at path keyed by owner/repo, each repository once ignoring case as GitHub names do; value checks an entry.
export function repoKeyErrors(repos: unknown, path: string, value: (entry: unknown, at: string) => string[]): string[] {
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
    found.push(...value(entry, at));
  }
  return found;
}

// The errors of the limits of a watch entry or the project config at path: maxWorkers and maxOpenPullRequests, each a whole number.
export const limitErrors = (entry: Record<string, unknown>, path: string) => [
  ...(entry['maxWorkers'] !== undefined && !isWhole(entry['maxWorkers'], [1, MAX_WORKERS]) ? [`${path}.maxWorkers: must be a whole number from 1 to ${MAX_WORKERS}`] : []),
  ...(entry['maxOpenPullRequests'] !== undefined && !isWhole(entry['maxOpenPullRequests'], [1, MAX_OPEN]) ? [`${path}.maxOpenPullRequests: must be a whole number from 1 to ${MAX_OPEN}`] : []),
];

const AREA = /^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;
// The errors of a repository entry's areas at path: each area a name and its path globs, as a list or as { paths } with the area's own limits.
function areaErrors(areas: unknown, path: string): string[] {
  if (!isObject(areas)) return [`${path}: must be an object of areas, each a list of path globs`];
  return entries(areas).flatMap(([name, area]) => {
    const at = `${path}[${JSON.stringify(shown(name))}]`;
    if (!AREA.test(name) || name.toLowerCase() === SHARED) return [`${at}: must be a name of 1 to 50 letters, digits, - and _ that starts with a letter or digit, other than ${SHARED}, which holds the paths outside every area`];
    const bad = Array.isArray(area) ? [] : unknownKeys(area, at, ['paths', 'maxWorkers', 'maxOpenPullRequests']);
    if (bad.length) return bad;
    const paths = Array.isArray(area) ? area : (area as Record<string, unknown>)['paths'];
    return [
      ...(isStrings(paths) && (paths as string[]).length && (paths as string[]).every((g) => GLOB.test(g)) ? [] : [`${at}${Array.isArray(area) ? '' : '.paths'}: must be a list of path globs from the repository root, such as apps/web/**, without a leading / or ./, a trailing / or . or .. segments`]),
      ...(Array.isArray(area) ? [] : limitErrors(area as Record<string, unknown>, at)),
    ];
  });
}

// The errors of a watch entry at path: only the keys allowed, a priority of PRIORITY, a needsHuman of NEEDS_HUMAN or of named (the user
// config's levels), its actions, enabled true or false, a session provider, its limits, and a repository's path absolute.
function watchEntryErrors(entry: unknown, path: string, allowed: string[], named: string[], sandbox?: string): string[] {
  const bad = unknownKeys(entry, path, allowed);
  if (bad.length || !isObject(entry)) return bad;
  const sessionWhy = entry['session'] === undefined ? null : refusal('session', entry['session']);
  const why = !sessionWhy && sandbox !== undefined && entry['session'] !== undefined ? sandboxSessionWhy(sandbox, String(entry['session'])) : null;
  const sandboxWhy = why ? `sandbox: ${why}, and ${path}.session is ${shown(String(entry['session']))}` : null;
  return [
    ...oneOf(entry['priority'], PRIORITY, `${path}.priority`),
    ...askErrors(entry['needsHuman'], `${path}.needsHuman`, named),
    ...actionsErrors(entry['actions'], `${path}.actions`),
    ...(entry['enabled'] !== undefined && typeof entry['enabled'] !== 'boolean' ? [`${path}.enabled: must be true or false`] : []),
    ...(sessionWhy ? [`${path}.${sessionWhy}`] : []),
    ...(sandboxWhy ? [sandboxWhy] : []),
    ...limitErrors(entry, path),
    ...(entry['path'] !== undefined && !(typeof entry['path'] === 'string' && isAbsolute(entry['path'])) ? [`${path}.path: must be the absolute path of the repository's clone`] : []),
    ...(entry['areas'] !== undefined ? areaErrors(entry['areas'], `${path}.areas`) : []),
  ];
}

// The errors of the usage caps, the machine's limits and mergeHours.
export function limitSettingErrors(doc: Record<string, unknown>): string[] {
  const found: string[] = [];
  const caps = doc['caps'];
  if (caps !== undefined) {
    const bad = unknownKeys(caps, 'caps', [...METRICS, 'waits', 'progress']);
    if (bad.length || !isObject(caps)) found.push(...bad);
    else {
      for (const key of [...METRICS, 'progress']) if (caps[key] !== undefined && typeof caps[key] !== 'boolean') found.push(`caps.${key}: must be true or false`);
      if (caps['waits'] !== undefined && caps['waits'] !== false && !isWhole(caps['waits'], RANGE.hours)) found.push(`caps.waits: must be false or a whole number of hours from ${RANGE.hours[0]} to ${RANGE.hours[1]}`);
    }
  }
  const max = doc['maxWorkers'];
  if (max !== undefined && max !== 'auto' && !(typeof max === 'number' && Number.isInteger(max) && max >= 1 && max <= MAX_WORKERS)) found.push(`maxWorkers: must be "auto" or a whole number from 1 to ${MAX_WORKERS}`);
  if (doc['maxOpenPullRequests'] !== undefined && !isWhole(doc['maxOpenPullRequests'], [1, MAX_OPEN])) found.push(`maxOpenPullRequests: must be a whole number from 1 to ${MAX_OPEN}`);
  if (doc['maxNeedsOwner'] !== undefined && !isWhole(doc['maxNeedsOwner'], [1, MAX_OPEN])) found.push(`maxNeedsOwner: must be a whole number from 1 to ${MAX_OPEN}`);
  const hours = doc['mergeHours'];
  if (hours !== undefined && !(typeof hours === 'string' && HOURS.test(hours) && hours.slice(0, 5) !== hours.slice(6))) found.push('mergeHours: must be a window of local time as HH:MM-HH:MM, its start and end different');
  return found;
}
// The errors of scheduleHours, sessionHours and app.
export function hourErrors(doc: Record<string, unknown>): string[] {
  const found: string[] = [];
  for (const key of ['scheduleHours', 'sessionHours']) {
    const hours = doc[key];
    if (hours !== undefined && !isWhole(hours, RANGE.hours)) found.push(`${key}: ${wholeRule(RANGE.hours)}`);
  }
  const app = doc['app'];
  if (app !== undefined) {
    const bad = unknownKeys(app, 'app', APP_KEYS);
    if (bad.length || !isObject(app)) found.push(...bad);
    else for (const key of APP_KEYS) if (app[key] !== undefined && !isWhole(app[key], RANGE.positive)) found.push(`app.${key}: must be a whole number of 1 or more`);
  }
  return found;
}
// The errors of watch; its entries are held to the user config's levels and sandbox.
export function watchErrors(doc: Record<string, unknown>): string[] {
  const watch = doc['watch'];
  if (watch === undefined) return [];
  const found: string[] = [];
  const named = isObject(doc['levels']) ? Object.keys(doc['levels']) : [];
  const box = doc['sandbox'];
  const activeBox = typeof box === 'string' && refusal('sandbox', box) === null ? box : undefined;
  const bad = unknownKeys(watch, 'watch', ['owners', 'repos', 'paused', 'cleanupTime', 'logLevel', 'logDays']);
  if (bad.length || !isObject(watch)) found.push(...bad);
  else {
    if (watch['cleanupTime'] !== undefined && !(typeof watch['cleanupTime'] === 'string' && TIME_OF_DAY.test(watch['cleanupTime']))) found.push('watch.cleanupTime: must be a time of day as HH:MM, 00:00 to 23:59');
    if (watch['logLevel'] !== undefined && !(LEVELS as readonly unknown[]).includes(watch['logLevel'])) found.push(`watch.logLevel: must be one of ${LEVELS.join(', ')}`);
    const days = watch['logDays'];
    if (days !== undefined && !isWhole(days, RANGE.logDays)) found.push(`watch.logDays: ${wholeRule(RANGE.logDays)}`);
    // The owners with an entry, in lower case.
    const owners = new Set<string>();
    const repoEntries = (repos: unknown, at: string, owner?: string) => repoKeyErrors(repos, at, (entry, where) => watchEntryErrors(entry, where, ['path', 'priority', 'needsHuman', 'actions', 'enabled', 'session', 'maxWorkers', 'maxOpenPullRequests', 'areas'], named, activeBox))
      .concat(isObject(repos) ? entries(repos).flatMap(([name]) => (owner === undefined || name.toLowerCase().startsWith(`${owner.toLowerCase()}/`) ? [] : [`${at}[${JSON.stringify(shown(name))}]: not a repository of ${shown(owner)}`])) : []);
    const ownerMap = watch['owners'];
    if (ownerMap !== undefined && !isObject(ownerMap)) found.push('watch.owners: must be an object keyed by GitHub user or organization login');
    for (const [login, entry] of isObject(ownerMap) ? entries(ownerMap) : []) {
      const at = `watch.owners[${JSON.stringify(shown(login))}]`;
      if (!LOGIN.test(login)) { found.push(`${at}: must name a GitHub user or organization login`); continue; }
      if (owners.has(login.toLowerCase())) found.push(`${at}: names the same owner as another key`);
      owners.add(login.toLowerCase());
      found.push(...watchEntryErrors(entry, at, ['priority', 'needsHuman', 'actions', 'enabled', 'session', 'maxWorkers', 'maxOpenPullRequests', 'repos'], named, activeBox));
      if (isObject(entry) && entry['repos'] !== undefined) found.push(...repoEntries(entry['repos'], `${at}.repos`, login));
    }
    if (watch['repos'] !== undefined) {
      found.push(...repoEntries(watch['repos'], 'watch.repos'));
      // One place per repository: a watched owner's repository goes under its owner.
      for (const [name] of isObject(watch['repos']) ? entries(watch['repos']) : []) {
        const owner = name.split('/')[0] ?? '';
        if (owners.has(owner.toLowerCase())) found.push(`watch.repos[${JSON.stringify(shown(name))}]: its owner is in watch.owners, put it under watch.owners[${JSON.stringify(shown(owner))}].repos`);
      }
    }
    const paused = watch['paused'];
    if (paused !== undefined && !(isStrings(paused) && (paused as string[]).every((r) => REPO_NAME.test(r)) && once(paused as string[]))) found.push('watch.paused: must be a list of repositories as owner/repo, without .git, each once');
  }
  return found;
}

export function resolveWatch({ user, repo, repoFile }: Layers): { settings: WatchSettings; sources: Sources } {
  const given = (user['watch'] as Partial<Watch> | undefined) ?? {};
  const watch: Watch = {
    owners: Object.fromEntries(entries(given.owners ?? {}).map(([login, o]) => {
      const { repos, ...rest } = o as Watched['owners'][string];
      return [login, { ...rest, repos: Object.fromEntries(entries(repos ?? {})) }];
    })) as Watch['owners'],
    repos: Object.fromEntries(entries(given.repos ?? {})) as Watch['repos'],
    paused: given.paused ?? [],
    cleanupTime: given.cleanupTime ?? CLEANUP_TIME,
    logLevel: given.logLevel ?? LOG_LEVEL,
    logDays: given.logDays ?? LOG_DAYS,
  };
  // The repository's limits where repo names it: its watch entry's, else its priority's, each the smaller of that and the project
  // config's, so the file only lowers them. A higher project value is not refused: the bound differs from machine to machine.
  const lowered = repoFile?.settings['limits'] as Partial<Limits> | undefined;
  const limits = repo ? limitsOf(watch, repo, repoFile?.settings['priority'] as Priority | undefined).repo : null;
  for (const key of ['maxWorkers', 'maxOpenPullRequests'] as const) {
    const value = lowered?.[key];
    if (limits && value !== undefined) limits[key] = Math.min(limits[key], value);
  }
  // A limit names the layer whose value holds: the project config where its value lowers it, else the user config where its watch
  // entries change it, else the project config where its priority does, else default.
  const committed = repoFile?.settings['priority'] as Priority | undefined;
  const none = { owners: {}, repos: {} };
  const limitSources = limits && repo ? (['maxWorkers', 'maxOpenPullRequests'] as const).map((key): [string, Layer] => {
    const value = lowered?.[key];
    const layer: Layer = value !== undefined && value === limits[key] ? 'project'
      : limitsOf(none, repo, committed).repo[key] !== limitsOf(watch, repo, committed).repo[key] ? 'user'
      : limitsOf(none, repo, committed).repo[key] !== limitsOf(none, repo).repo[key] ? 'project' : 'default';
    return [`limits.${key}`, layer];
  }) : [];
  return {
    settings: {
      caps: { ...Object.fromEntries(METRICS.map((m) => [m, (user['caps'] as Partial<Record<Metric, boolean>> | undefined)?.[m] ?? CAPS[m]])), waits: (user['caps'] as { waits?: number | false } | undefined)?.waits ?? WAIT_HOURS, progress: (user['caps'] as { progress?: boolean } | undefined)?.progress ?? true } as WatchSettings['caps'],
      maxWorkers: (user['maxWorkers'] as number | 'auto' | undefined) ?? 'auto',
      maxOpenPullRequests: (user['maxOpenPullRequests'] as number | undefined) ?? HOST_OPEN,
      maxNeedsOwner: (user['maxNeedsOwner'] as number | undefined) ?? NEEDS_OWNER_MAX,
      mergeHours: (user['mergeHours'] as string | undefined) ?? MERGE_HOURS,
      scheduleHours: (user['scheduleHours'] as number | undefined) ?? SCHEDULE_HOURS,
      sessionHours: (user['sessionHours'] as number | undefined) ?? SESSION_HOURS,
      app: Object.fromEntries(APP_KEYS.map((key) => [key, (user['app'] as Partial<AppThresholds> | undefined)?.[key] ?? APP_THRESHOLDS[key]])) as AppThresholds,
      priority: (repoFile?.settings['priority'] as Priority | undefined) ?? null,
      limits,
      watch,
    },
    sources: limitSources,
  };
}

export function watchForms(d: WatchSettings): Record<string, Schema> {
  const limits = { maxWorkers: whole([1, MAX_WORKERS], 'The most workers the watcher runs at once there.'), maxOpenPullRequests: whole([1, MAX_OPEN], 'The most open pull requests there at which the watcher still starts a build.') };
  const entry = { priority: { enum: [...PRIORITY], description: 'Its priority in the watcher\'s start order.' }, needsHuman: { anyOf: [{ enum: [...REPO_LEVELS] }, { type: 'string', description: 'A name of levels.' }], description: `How much the watcher asks the owner there: ${REPO_LEVELS.join(', ')} or a level of levels.` }, actions: actionsForm('Rows over its level\'s, per action; the repository\'s entry\'s over its owner\'s.'), enabled: bool('false switches it off.'), session: SESSION_FORM, ...limits };
  const repoEntry = fields({ path: pattern(ABSOLUTE, 'The absolute path of the repository\'s clone.'), ...entry, areas: { type: 'object', description: 'Areas of the repository, each a list of path globs or { paths, maxWorkers, maxOpenPullRequests }.' } }, 'A watched repository.');
  return {
    caps: fields({
      ...Object.fromEntries(METRICS.map((m) => [m, bool(`true stops a job at its ${m} cap.`, d.caps[m])])),
      waits: { anyOf: [{ const: false }, whole(RANGE.hours, 'Hours')], default: d.caps.waits, description: 'The hours of waits after which the watcher sets a job aside; false: never.' },
      progress: bool('true stops a worker that makes no progress.', d.caps.progress),
    }, 'The usage caps that stop a job.'),
    maxWorkers: { anyOf: [{ const: 'auto' }, whole([1, MAX_WORKERS], 'Workers')], default: d.maxWorkers, description: 'The most workers the watcher runs at once on this machine.' },
    maxOpenPullRequests: whole([1, MAX_OPEN], 'The most open pull requests per repository at which the watcher still starts a build.', d.maxOpenPullRequests),
    maxNeedsOwner: whole([1, MAX_OPEN], 'The open pull requests of the watcher\'s workers with the needs-human label at which no ready issue starts.', d.maxNeedsOwner),
    mergeHours: { ...pattern(HOURS, 'The daily window of local time, HH:MM-HH:MM, in which a pull request of merge grade medium merges; an end before the start runs across midnight.'), default: d.mergeHours },
    scheduleHours: whole(RANGE.hours, 'The hours a scheduled run runs before the watcher stops it.', d.scheduleHours),
    sessionHours: whole(RANGE.hours, 'The hours a pull request with cl:session and no worker, or an issue claim without a heartbeat, keeps the label.', d.sessionHours),
    watch: fields({
      owners: keyed(LOGIN, fields({ ...entry, repos: keyed(REPOSITORY, repoEntry, 'Its repositories with settings of their own.') }, 'A watched owner.'), 'The owners whose repositories the watcher polls, by login.'),
      repos: keyed(REPOSITORY, repoEntry, 'The repositories the watcher polls, by owner/repo.'),
      paused: { type: 'array', items: pattern(REPOSITORY, 'A repository as owner/repo.'), uniqueItems: true, description: 'The repositories where the watcher starts and merges nothing.' },
      cleanupTime: { ...pattern(TIME_OF_DAY, 'The daily cleanup\'s time, HH:MM.'), default: d.watch.cleanupTime },
      logLevel: { enum: [...LEVELS], default: d.watch.logLevel, description: 'The watcher\'s log level.' },
      logDays: whole(RANGE.logDays, 'The days the watcher keeps its log and task records.', d.watch.logDays),
    }, 'What the watcher polls and how it logs.'),
    app: fields({
      stalePollMinutes: whole(RANGE.positive, 'The minutes after which Home marks the watcher\'s last poll red.', d.app.stalePollMinutes),
      failedTaskHours: whole(RANGE.positive, 'The hours within which Home marks a task that gave up red.', d.app.failedTaskHours),
      usageNearPoints: whole(RANGE.positive, 'The points below its usage line within which Home marks an account amber.', d.app.usageNearPoints),
    }, 'The thresholds of the app\'s Home.'),
  };
}
