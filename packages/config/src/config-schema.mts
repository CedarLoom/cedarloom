// The JSON Schema --schema prints: each kind's forms, with the layers that may set each key and what it changes.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readJson } from './files.mts';
import { DEFAULTS } from './layers.mts';
import { resolveConfig } from './resolve.mts';
import { OWNER_KEYS, PROJECT_KEYS, REPO_KEYS, USER_KEYS } from './setting-keys.mts';
import { accountForms } from './settings-accounts.mts';
import { ACTION_EFFECTS, actionForms } from './settings-actions.mts';
import { ALERT_EFFECTS, alertForms } from './settings-alerts.mts';
import { FLOW_EFFECTS, flowForms } from './settings-flow.mts';
import { FEATURES, GUARD_EFFECTS, guardForms } from './settings-guard.mts';
import { MERGE_EFFECTS, mergeForms } from './settings-merge.mts';
import { agentModelsOf, modelForms } from './settings-models.mts';
import { MONITOR_EFFECTS, monitorForms } from './settings-monitor.mts';
import { PROVIDER_EFFECTS, providerForms } from './settings-providers.mts';
import { type Grades, ROLE_EFFECTS, roleForms } from './settings-roles.mts';
import { RULES_EFFECTS, rulesForms } from './settings-rules.mts';
import { SESSION_EFFECTS, sessionForms } from './settings-session.mts';
import { LOGIN, WATCH_EFFECTS, watchForms } from './settings-watch.mts';
import { type Effect, fields, keyed, Refused, REPOSITORY, type Schema } from './values.mts';

// The keys of each effect, as --schema labels them; features and repos carry the effects of what they hold.
const EFFECTS: Record<string, Effect[]> = {
  ...ROLE_EFFECTS, ...GUARD_EFFECTS, ...MONITOR_EFFECTS, ...MERGE_EFFECTS, ...FLOW_EFFECTS, ...PROVIDER_EFFECTS, ...ALERT_EFFECTS, ...RULES_EFFECTS, ...SESSION_EFFECTS, ...WATCH_EFFECTS, ...ACTION_EFFECTS,
};

// The JSON Schema --schema prints: every top-level key of USER_KEYS, REPO_KEYS and PROJECT_KEYS, and each features.<name>, with
// x-scopes, the layers cedarloom config set --scope writes it in, from those lists and FEATURES; x-on-only where a project config may
// only turn it on; x-effect from EFFECTS; and, where the project config takes it in another form, x-project, a reference to that form
// in cedarloom.schema.json, which $defs.project holds whole. Each key's own form is the user and local config's: never narrower than
// the loader's checks, it leaves some to them (a model and effort per agent, a scorer's name), and a write the form takes may still be
// refused. Defaults come from the loader's resolved defaults.
export function configSchema(): Schema {
  const d = resolveConfig({ project: null, skipUser: true });
  const defaults = readJson(DEFAULTS) as { models: Record<string, unknown>; grades: Grades };
  const project = JSON.parse(readFileSync(fileURLToPath(new URL('cedarloom.schema.json', import.meta.url)), 'utf8').replaceAll('"#/$defs/', '"#/$defs/project/$defs/')) as { properties: Record<string, Schema> } & Schema;
  const forms: Record<string, Schema> = {
    ...roleForms(d, defaults.models), ...guardForms(d), ...monitorForms(d), ...mergeForms(d), ...flowForms(d), ...providerForms(d), ...alertForms(d), ...accountForms(), ...rulesForms(), ...sessionForms(d), ...watchForms(d), ...modelForms(), ...actionForms(),
  };
  forms['repos'] = keyed(REPOSITORY, fields(Object.fromEntries(REPO_KEYS.map((k) => [k, forms[k] ?? {}])), 'A repository\'s settings.'), 'The local config: each repository\'s settings, by owner/repo.');
  forms['owners'] = keyed(LOGIN, fields(Object.fromEntries(OWNER_KEYS.map((k) => [k, forms[k] ?? {}])), 'An owner\'s settings, for each of its repositories.'), 'The owner config: settings each repository of an owner takes, by login, under its repos section.');
  const effects: Record<string, Effect[]> = {
    ...EFFECTS,
    features: [...new Set(Object.keys(FEATURES).flatMap((k) => EFFECTS[`features.${k}`] ?? []))],
  };
  effects['repos'] = [...new Set(REPO_KEYS.flatMap((k) => effects[k] ?? []))];
  effects['owners'] = [...new Set(OWNER_KEYS.flatMap((k) => effects[k] ?? []))];
  const keys = [...new Set([...USER_KEYS, ...REPO_KEYS, ...PROJECT_KEYS])].filter((k) => k !== '$schema');
  const named = [...keys, ...Object.keys(FEATURES).map((k) => `features.${k}`)];
  for (const key of Object.keys(effects)) if (!named.includes(key)) throw new Refused(`--schema: EFFECTS names ${key}, which no layer takes`);
  const properties = Object.fromEntries(keys.map((key) => {
    const own = PROJECT_KEYS.includes(key) ? project.properties[key] : undefined;
    if (PROJECT_KEYS.includes(key) && !own) throw new Refused(`--schema: cedarloom.schema.json has no ${key}`);
    const form = USER_KEYS.includes(key) ? forms[key] : { $ref: `#/$defs/project/properties/${key}` };
    if (!form) throw new Refused(`--schema: no definition of ${key}`);
    return [key, {
      ...form,
      'x-scopes': [...(USER_KEYS.includes(key) ? ['user'] : []), ...(OWNER_KEYS.includes(key) ? ['owner'] : []), ...(REPO_KEYS.includes(key) ? ['local'] : []), ...(PROJECT_KEYS.includes(key) ? ['project'] : [])],
      ...(effects[key]?.length ? { 'x-effect': effects[key] } : {}),
      ...(own && USER_KEYS.includes(key) ? { 'x-project': { $ref: `#/$defs/project/properties/${key}` } } : {}),
    }];
  }));
  for (const key of Object.keys(forms)) if (!keys.includes(key)) throw new Refused(`--schema: a definition of ${key}, which no layer takes`);
  const defs = Object.fromEntries(Object.entries(project).filter(([k]) => !['$schema', '$id', 'title'].includes(k)));
  return { $schema: project['$schema'], title: 'CedarLoom config', description: 'Every key of the user config, an owner\'s and a repository\'s section in it (owner, local) and the project config.', type: 'object', 'x-agents': agentModelsOf(defaults.grades), $defs: { project: defs }, properties };
}
