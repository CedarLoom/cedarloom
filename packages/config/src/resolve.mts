// The resolved config: each kind's settings from the layers of a load, and the layer that decides each key.
import { escaped } from '@cedarloom/shared/child';
import { lockedSettings, lockFile } from './guard-lock.mts';
import { layers, type Lookup } from './layers.mts';
import { ADDED_UP, OFF_WINS, REPO_SETTINGS, USER_ONLY } from './setting-keys.mts';
import { type AccountSettings, resolveAccounts } from './settings-accounts.mts';
import { type ActionSettings, replay, type Replayed, resolveActions } from './settings-actions.mts';
import { ALERT_SOURCES, type AlertSettings, resolveAlerts } from './settings-alerts.mts';
import { BRANCH_RULE_SOURCES, type BranchRuleSettings, resolveBranchRules } from './settings-branch-rules.mts';
import { FLOW_SOURCES, type FlowSettings, resolveFlow } from './settings-flow.mts';
import { FEATURE_SOURCES, type GuardSettings, LABEL_SOURCES, resolveGuard } from './settings-guard.mts';
import { DECISION_SOURCES, type MergeSettings, resolveMerge, REVIEW_BOT_SOURCES } from './settings-merge.mts';
import { type ModelSettings, resolveModels, skippedIn } from './settings-models.mts';
import { BENCH_SOURCES, MONITOR_SOURCES, type MonitorSettings, resolveMonitor } from './settings-monitor.mts';
import { PROVIDER_SOURCES, type ProviderSettings, resolveProviderSettings } from './settings-providers.mts';
import { resolveRoles, type RoleSettings } from './settings-roles.mts';
import { resolveSession, type SessionSettings } from './settings-session.mts';
import { resolveWatch, type WatchSettings } from './settings-watch.mts';
import { served, skippedNotice } from './skipped-candidates.mts';
import { isObject, type Layer, type Layers, Refused, setsField, valueAt } from './values.mts';

export type Resolved = {
  files: Partial<Record<Layer, string>>;
  // The layer that set each feature (features.<key>) and setting, see SOURCE_KEYS, and each limit (limits.<key>) where
  // repo names one.
  sources: Record<string, Layer>;
  ignored: string[];
  // The errors that leave one value out and keep the rest of its file, each named by its file and path: a features.improve, a flat
  // models.build below the critical class's model, which critical work keeps, and a model list whose every candidate is skipped, whose
  // own work holds.
  errors: string[];
  // The notice for the model candidates of the user config, its owners and repos sections included, that the loader skips
  // (skipped-candidates.mts); empty where it skips none.
  skipped: string[];
} & RoleSettings & GuardSettings & MonitorSettings & MergeSettings & BranchRuleSettings & FlowSettings & ProviderSettings & AlertSettings & AccountSettings & WatchSettings & SessionSettings & ModelSettings & ActionSettings;

// The keys sources names: each feature and each setting, labels by their fields; the model roles carry their own layer.
const SOURCE_KEYS = [
  ...FEATURE_SOURCES,
  ...REPO_SETTINGS.filter((k) => !['features', 'guard', 'alerts', 'bench', 'providers', 'labels', 'reviewBots', 'branchRules', 'flow', 'gate', 'decisions'].includes(k)),
  ...DECISION_SOURCES, ...FLOW_SOURCES, ...PROVIDER_SOURCES, ...LABEL_SOURCES, ...REVIEW_BOT_SOURCES, ...BRANCH_RULE_SOURCES, ...BENCH_SOURCES, ...ALERT_SOURCES,
  ...USER_ONLY, 'priority', ...MONITOR_SOURCES,
];

// { files, ignored, errors, skipped, agents, grades, models, verifier, features, monitor, mode, merge, sensitivePaths, generated, trustedAuthors, reviewBots, dispatchWorkflows, alerts, daysKept, pluginAgent, usage, caps, maxWorkers, maxOpenPullRequests, maxNeedsOwner, workerPermissionMode, workers, session, terminalCommand,
// containerEngine, worktreesBesideClone, sessionHours, app, resumeOnReply, priority, autonomy, answers, scoring, bench, limits, watch }: build's, light's and each monitor role's { grade, candidates, layer }, each layer replacing the ones before it role by role, the project config's
// list keeping the other agents' candidates before it. A grade names its row of the grade table on each of the user config's agents,
// in their order (claude alone by default); the user config's grades replace the default rows one by one. A repo
// layer (local or project) may raise a role above the layers before it, never lower it: each of its Claude candidates, a grade's by its row, ranks at least
// the first Claude candidate before it, as a cloned repository must not weaken a check or a worker, nor a project config what the
// owner set for the repository on this machine. review is the list of reviewers: the user layer's list replaces the default's,
// and a repo layer adds reviewers, each once, never removing one. verifier, the Claude candidate of the verifier and the critical
// recheck, is the strongest Claude candidate of the reviewers, the default's counting too while only the project config names one,
// so that file can raise it, never lower it. For the same reason merge is on only where the
// user or local layer turns it on and no layer turns it off; sensitivePaths and generated add up over the layers, alerts.enabled and
// resumeOnReply and stacks are on only while no layer turns them off, and a project limit only lowers. trustedAuthors adds up over
// the layers too, so a repo layer adds logins and never drops the user config's; so does dispatchWorkflows, which only the user and
// local config set. Each feature, mode, daysKept and each field of scoring and bench come from the last
// layer that sets them; monitor comes from the user config alone. priority: the project config's, which only lowers the watch entry's (order.mts priorityOf), else null. autonomy.level: the user config's, its watch entry's over it where
// repo names one, made stricter by the project config's (settings-actions.mts resolveActions). ignored: the project config's keys this version does not know, each by its path (projectErrors). errors and skipped: see Resolved.
export function resolveConfig(lookup: Lookup = {}): Resolved {
  return resolveFull(lookup).result;
}

// The providers for a script that reads nothing else of the config: a refused user config is no reason not to read a pull request or
// an issue, so it warns and the default providers apply. A refused project config still stops.
export function resolveProviders(lookup: Lookup = {}): Resolved['providers'] {
  try { return resolveConfig(lookup).providers; } catch (e) {
    if (!(e instanceof Refused) || e.file !== 'user') throw e;
    console.error(`warning: user config refused, the default providers apply: ${escaped((e.message.split('\n')[0] ?? '').trim())}`);
    return resolveConfig({ ...lookup, skipUser: true }).providers;
  }
}

// The resolved config, and the top-level session, which a watch entry without its own takes.
export function resolveFull(lookup: Lookup = {}): { result: Resolved; defaultSession: string } {
  const { project = '.', repo, env = process.env, lock = lockFile() } = lookup;
  const read = layers({ ...lookup, project, env });
  const userFound = read.find(({ layer }) => layer === 'user');
  const user = userFound?.settings ?? {};
  const models = resolveModels(user);
  const skipped = skippedNotice(userFound?.path ?? '', skippedIn(user, models.modelServers));
  // The project config names Claude candidates only, so it has none to skip, and its unknown keys, any text, are not walked.
  const found = read.map((layer) => (layer.layer === 'project' ? layer : { ...layer, models: served(layer.models, layer.at, models.modelServers) }));
  const files: Resolved['files'] = {};
  for (const { layer, path, at } of found) files[layer] = layer === 'owner' || layer === 'local' ? `${path} ${at.replace(/\.models$/, '')}` : path;
  const repoFile = found.find(({ layer }) => layer === 'project');
  const all: Layers = { found, user, owners: found.filter(({ layer }) => layer !== 'project'), repoFile, repo, env };
  const roles = resolveRoles(all, files);
  const guard = resolveGuard(all, lock === undefined ? undefined : lockedSettings(lock).settings);
  const flow = resolveFlow(all, guard.labels, models.modelServers);
  const watch = resolveWatch(all);
  const session = resolveSession(all, watch.settings.watch);
  const actions = resolveActions(all, watch.settings.watch);
  // The layer that decides each key, as it resolves: a switch any layer turns off names the first layer turning it off, merge the
  // last user or local layer turning it on, a list the last layer adding to it (reviewBots.logins, where none adds, the last whose empty list replaces its default), any other key the last layer that sets it (an object
  // with no field set sets nothing); else default.
  const sourceOf = (key: string): Layer => {
    const keys = key.split('.');
    const set = found.filter(({ layer, settings }) => {
      const value = valueAt(settings, keys);
      return layer !== 'default' && (ADDED_UP.includes(key) ? Array.isArray(value) && value.length > 0 : setsField(value));
    });
    if (key === 'reviewBots.logins' && set.length === 0) return found.findLast(({ layer, settings }) => layer !== 'default' && Array.isArray(valueAt(settings, keys)))?.layer ?? 'default';
    const off = OFF_WINS.includes(key) ? set.find(({ settings }) => valueAt(settings, keys) === false) : undefined;
    return (off ?? set.findLast(({ layer }) => key !== 'merge' || layer !== 'project'))?.layer ?? 'default';
  };
  return {
    defaultSession: session.defaultSession,
    result: {
      files,
      sources: Object.fromEntries([...SOURCE_KEYS.map((key): [string, Layer] => [key, sourceOf(key)]), ...watch.sources, ...actions.sources, ...session.sources, ...flow.sources, ...Object.entries(guard.guard.rules).flatMap(([id, rule]) => Object.entries(rule.layers).flatMap(([key, layer]): [string, Layer][] => (layer === 'lock' ? [] : [[`guard.rules.${id}.${key}`, layer]]))), ...guard.guard.own.flatMap(({ id, layer }): [string, Layer][] => (layer === 'lock' ? [] : [[`guard.rules.${id}`, layer]]))]),
      ignored: repoFile?.ignored ?? [],
      errors: [...roles.errors, ...found.flatMap(({ path, at, settings }) => (isObject(settings['features']) && Object.hasOwn(settings['features'], 'improve') ? [`${path}: ${at.replace(/models$/, '')}features.improve: no such key, ignored; the kaizen skill's switch is features.kaizen`] : [])), ...roles.emptied, ...flow.emptied],
      skipped,
      ...roles.settings,
      ...guard,
      ...resolveMonitor(all),
      ...resolveMerge(all),
      ...resolveBranchRules(all),
      ...flow.settings,
      ...resolveProviderSettings(all),
      ...resolveAlerts(all),
      ...resolveAccounts(all),
      ...watch.settings,
      ...session.settings,
      ...models,
      ...actions.settings,
    },
  };
}

// replay (settings-actions.mts) over this machine's user config. textOf: the text of a repository's project config, null where it has none,
// undefined where it is not known, as one the loader refuses is.
export function replayAs<L extends Parameters<typeof replay>[0][number]>(lines: L[], level: string, at: string | undefined, textOf: (repo: string) => string | null | undefined, env: Lookup['env']): Replayed<L> {
  const user = layers({ project: null, env }).find(({ layer }) => layer === 'user')?.settings ?? {};
  return replay(lines, user, level, at, (repo) => {
    const text = textOf(repo);
    if (typeof text !== 'string') return text;
    try { return layers({ project: null, repo, repository: '-', text, env }).find(({ layer }) => layer === 'project'); } catch (e) { if (e instanceof Refused) return undefined; throw e; }
  });
}
