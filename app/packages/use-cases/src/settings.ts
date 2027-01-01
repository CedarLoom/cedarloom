import { join } from 'node:path';
import {
  type AgentSetup,
  agentSetupOf,
  ConfigCompare,
  ConfigFeatures,
  ConfigFiles,
  type ConfigScope,
  ConfigShow,
  ConfigThresholds,
  type AttentionThresholds,
  type FeatureStates,
  type FeatureSwitch,
  type FeatureSwitched,
  featureEffects,
  type Finding,
  type JsonValue,
  overridesOf,
  SchemaNode,
  type SettingOverrides,
  type SettingScope,
  type SettingSet,
  type SettingsRead,
  SettingValues,
  settingRefusal,
  valueRefusal,
  partRefusal,
  scopeRefusal,
  withoutSecrets,
} from '@cedarloom/core';
import type { z } from 'zod';
import type { ChangeRoot } from './change-roots.ts';
import { type Exec, stoppedEarly } from './command-runner.ts';
import type { ConfigFileRead } from './config-file.ts';
import type { Opened } from './opened.ts';
import { failed, printed, whole } from './command-output.ts';

/** Each agent's config against CedarLoom's suggestions, from `cedarloom config compare`. */
export const configCompare = (exec: Exec): Promise<Opened<ConfigCompare>> =>
  whole(exec, 'cedarloom', ['config', 'compare'], ConfigCompare);

/** Each model role, from `cedarloom config show --json`. */
export const agentSetup = async (exec: Exec): Promise<Opened<AgentSetup>> => {
  const read = await whole(exec, 'cedarloom', ['config', 'show', '--json', '--local'], ConfigShow);
  return read.ok ? { ok: true, value: agentSetupOf(read.value) } : read;
};

/**
 * Each feature switch with its state, default, the layer that set it, its model use and what a change of it affects, the user
 * config and the repository whose folder `exec` runs in, from `cedarloom config show --json` and `cedarloom config schema --json`.
 */
export const featureStates = async (exec: Exec): Promise<Opened<FeatureStates>> => {
  const [shown, schema] = await Promise.all([
    whole(exec, 'cedarloom', ['config', 'show', '--json', '--local'], ConfigFeatures),
    whole(exec, 'cedarloom', ['config', 'schema', '--json'], SchemaNode),
  ]);
  if (!shown.ok) return shown;
  if (!schema.ok) return schema;
  const features = Object.entries(shown.value.features).map(([name, state]) => [
    name,
    { ...state, effects: featureEffects(schema.value, name) },
  ]);
  return { ok: true, value: { ...shown.value, features: Object.fromEntries(features) } };
};

// Sets a key in a scope with `cedarloom config set`, which writes only a result its loader accepts, keeps the file
// before as .bak and wakes the watcher; the reason it printed for a refusal, which it exits 1 with.
export const configSet = async (exec: Exec, scope: SettingScope, key: string, value: string): Promise<Opened<null>> => {
  const args = ['config', 'set', '--scope', scope, key, value];
  const done = await exec('cedarloom', args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
  if (done.exitCode === 1) {
    const reason = `${done.stderr}${done.stdout}`.trim();
    return { ok: false, refusal: { code: 'config.refused', params: { key, reason } } };
  }
  return done.exitCode === 0 ? { ok: true, value: null } : failed('cedarloom', args, done);
};

// Resolves the config key for a feature or part switch, or returns the refusal blocking it.
const switchTarget = (states: FeatureStates, { feature, part, scope, on }: FeatureSwitch): Opened<string> => {
  const refusal =
    part === undefined ? scopeRefusal(states, feature, scope, on) : partRefusal(states, { feature, part, scope, on });
  if (refusal !== null) return { ok: false, refusal };
  const key = part ?? states.features[feature]?.key ?? null;
  return key === null
    ? { ok: false, refusal: { code: 'config.feature', params: { key: feature } } }
    : { ok: true, value: key };
};

/**
 * Turns a feature, or one of its parts, on or off in a config scope with `cedarloom config set`, then wakes the watcher; the
 * features after it, with a warning when the wake failed. By the features before it, it refuses a feature cedarloom does not
 * list, a part the feature does not list and a scope the change may not use.
 */
export const featureSwitch = async (exec: Exec, change: FeatureSwitch): Promise<Opened<FeatureSwitched>> => {
  const before = await featureStates(exec);
  if (!before.ok) return before;
  const target = switchTarget(before.value, change);
  if (!target.ok) return target;
  const set = await configSet(exec, change.scope, target.value, String(change.on));
  if (!set.ok) return set;
  // The change is written, so a wake that did not end is a warning as well.
  const polled = await printed(exec, 'cedarloom', ['poll']).catch((error: unknown): Opened<string> => {
    if (!stoppedEarly(error)) throw error;
    return { ok: false, refusal: { code: 'command.stopped', params: { command: 'cedarloom poll' } } };
  });
  const findings: Finding[] = polled.ok ? [] : [{ ...polled.refusal, severity: 'warning' }];
  const states = await featureStates(exec);
  return states.ok ? { ok: true, value: { ...states.value, findings } } : states;
};

/** Reads a cedarloom.json that `cedarloom config show` names; null when it does not exist. */
export type ConfigRead = (path: string, read: ConfigFileRead) => Promise<Opened<SettingValues | null>>;

export const isEntry = (value: JsonValue | undefined): value is SettingValues =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The settings of a config file config show names, none where it names none or the file does not exist.
const settingsAt = async (
  config: ConfigRead,
  path: string | undefined,
  link: boolean,
): Promise<Opened<SettingValues>> => {
  if (path === undefined) return { ok: true, value: {} };
  const read = await config(path, { link });
  return read.ok ? { ok: true, value: read.value ?? {} } : read;
};

// The entry of a section keyed by name, matched ignoring case as cedarloom does; none without one.
const entryOf = (section: JsonValue | undefined, name: string | undefined): SettingValues => {
  const found =
    isEntry(section) && name !== undefined
      ? Object.entries(section).find(([key]) => key.toLowerCase() === name.toLowerCase())
      : undefined;
  return isEntry(found?.[1]) ? found[1] : {};
};

// The user config, and its entries of the repository's owner and of the repository.
const userScopes = (user: SettingValues, repo: string | null) => ({
  user,
  owner: entryOf(user['owners'], repo?.split('/')[0]),
  local: entryOf(user['repos'], repo ?? undefined),
});

/** What `cedarloom config show` answers, and each scope's settings from the files it names, a project config never through a link. */
export const scopeSettings = async (
  exec: Exec,
  config: ConfigRead,
): Promise<Opened<{ shown: z.infer<typeof ConfigFiles>; scopes: Record<ConfigScope, SettingValues> }>> => {
  const shown = await whole(exec, 'cedarloom', ['config', 'show', '--json', '--local'], ConfigFiles);
  if (!shown.ok) return shown;
  const { files, repo } = shown.value;
  const user = await settingsAt(config, files.user, true);
  if (!user.ok) return user;
  const project = await settingsAt(config, files.project, false);
  if (!project.ok) return project;
  return {
    ok: true,
    value: { shown: shown.value, scopes: { ...userScopes(user.value, repo), project: project.value } },
  };
};

// The value in effect of each key config show names a layer for, from what it prints without the secrets; a key it prints in
// another form has none, as the maps only the user config sets.
const valuesInEffect = (schema: SchemaNode, { sources, ...rest }: z.infer<typeof ConfigFiles>): SettingValues => {
  const { values: shown } = withoutSecrets(SettingValues.parse(rest));
  return Object.fromEntries(
    Object.keys(sources).flatMap((key) => {
      const path = key.split('.');
      const value = path.reduce<JsonValue | undefined>(
        (at, part) => (isEntry(at) && Object.hasOwn(at, part) ? at[part] : undefined),
        shown,
      );
      const ofUser = !(schema.properties?.[path[0] ?? '']?.['x-scopes'] ?? []).includes('owner');
      return value === undefined || value === null || (ofUser && isEntry(value)) ? [] : [[key, value]];
    }),
  );
};

// What host.json sets, in the form of the file, whose keys are at most one section deep.
const hostValues = (settings: z.infer<typeof ConfigFiles>['host']['settings']): SettingValues => {
  const values: SettingValues = {};
  for (const [key, { value, layer }] of Object.entries(settings)) {
    if (layer === 'default') continue;
    const [top = '', name] = key.split('.');
    const section = values[top];
    values[top] = name === undefined ? value : { ...(isEntry(section) ? section : {}), [name]: value };
  }
  return values;
};

// The settings as cedarloom has them now, under a schema read before or on its way.
const settingsUnder = async (
  under: SchemaNode | Promise<Opened<SchemaNode>>,
  exec: Exec,
  config: ConfigRead,
): Promise<Opened<SettingsRead>> => {
  const [schema, read] = await Promise.all([
    under instanceof Promise ? under : { ok: true as const, value: under },
    scopeSettings(exec, config),
  ]);
  if (!schema.ok) return schema;
  if (!read.ok) return read;
  const { repo, sources, answers, host } = read.value.shown;
  const { user, owner, local, project } = read.value.scopes;
  const [shownUser, shownOwner, shownLocal, shownProject] = [
    withoutSecrets(user),
    withoutSecrets(owner),
    withoutSecrets(local),
    withoutSecrets(project),
  ];
  return {
    ok: true,
    value: {
      schema: schema.value,
      values: {
        user: shownUser.values,
        owner: shownOwner.values,
        local: shownLocal.values,
        project: shownProject.values,
      },
      hidden: {
        user: shownUser.hidden,
        owner: shownOwner.hidden,
        local: shownLocal.hidden,
        project: shownProject.hidden,
      },
      sources,
      resolved: { 'autonomy.actions': answers },
      inEffect: valuesInEffect(schema.value, read.value.shown),
      repo,
      host: { file: host.file, values: hostValues(host.settings), error: host.error },
    },
  };
};

/** cedarloom's config schema as the last read of the settings gave it, which a write uses; an update of cedarloom drops it. */
export interface KeptSchema {
  value?: SchemaNode;
}

const schemaRead = async (exec: Exec, kept: KeptSchema): Promise<Opened<SchemaNode>> => {
  const schema = await whole(exec, 'cedarloom', ['config', 'schema', '--json'], SchemaNode);
  if (schema.ok) kept.value = schema.value;
  return schema;
};

/**
 * The Settings view's read: cedarloom's config schema, kept in `kept`, and each scope's settings from the files `cedarloom
 * config show` names, read only, with their secrets left out. The user scope is the user config without owners and repos, the owner and local
 * scopes its entries of the owner and of the repository whose folder `exec` runs in, the project scope that folder's cedarloom.json, never
 * through a link. What host.json sets is as config show prints it.
 */
export const settingsRead = (exec: Exec, config: ConfigRead, kept: KeptSchema): Promise<Opened<SettingsRead>> =>
  settingsUnder(schemaRead(exec, kept), exec, config);

/**
 * Sets a setting in a scope, or removes it with null, through `cedarloom config set` with the value as JSON; the
 * settings after it, both under the schema in `kept`, which it reads only where there is none. It refuses a value longer than a
 * setting takes and, by the settings before it, what settingRefusal names and any limit of a host.json the watcher refuses.
 */
export const settingSet = async (
  exec: Exec,
  config: ConfigRead,
  kept: KeptSchema,
  { path, scope, value }: SettingSet,
): Promise<Opened<SettingsRead>> => {
  const tooLong = valueRefusal({ path, value });
  if (tooLong !== null) return { ok: false, refusal: tooLong };
  const schema: Opened<SchemaNode> =
    kept.value === undefined ? await schemaRead(exec, kept) : { ok: true, value: kept.value };
  if (!schema.ok) return schema;
  const before = await settingsUnder(schema.value, exec, config);
  if (!before.ok) return before;
  const refusal = settingRefusal(before.value, { path, scope, value });
  if (refusal !== null) return { ok: false, refusal };
  // config set would take a change that mends a refused host.json, which starts workers again.
  const { error } = before.value.host;
  if (scope === 'host' && error !== null)
    return { ok: false, refusal: { code: 'config.refused', params: { key: path.join('.'), reason: error } } };
  const set = await configSet(exec, scope, path.join('.'), JSON.stringify(value));
  return set.ok ? settingsUnder(schema.value, exec, config) : set;
};

/**
 * The settings that the watched `repos` and their organizations set over the user config's: from the user config `cedarloom config
 * show` names, and the cedarloom.json of each clone in `roots`, never through a link; one that cannot be read is a warning.
 */
export const settingOverrides = async (
  exec: Exec,
  config: ConfigRead,
  { repos, roots }: { repos: readonly string[]; roots: readonly ChangeRoot[] },
): Promise<Opened<SettingOverrides>> => {
  const shown = await whole(exec, 'cedarloom', ['config', 'show', '--json', '--local'], ConfigFiles);
  if (!shown.ok) return shown;
  const user = await settingsAt(config, shown.value.files.user, true);
  if (!user.ok) return user;
  const projects = new Map<string, SettingValues>();
  const findings: Finding[] = [];
  const reads = await Promise.all(
    roots.map(async ({ repo, root }) => ({ repo, read: await config(join(root, 'cedarloom.json'), { link: false }) })),
  );
  for (const { repo, read } of reads) {
    if (!read.ok) findings.push({ ...read.refusal, severity: 'warning' });
    else if (read.value !== null) projects.set(repo, read.value);
  }
  return { ok: true, value: { overrides: overridesOf(user.value, projects, repos), findings } };
};

/** Home's thresholds as `cedarloom config show --json` prints them under `app`. */
export const attentionThresholds = (exec: Exec): Promise<Opened<AttentionThresholds>> =>
  whole(exec, 'cedarloom', ['config', 'show', '--json', '--local'], ConfigThresholds);
