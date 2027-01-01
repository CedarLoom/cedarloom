// The JSON Schema --schema prints: each kind's forms, with the layers that may set each key and what it changes.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readJson } from './files.mts';
import { settingForms } from './forms.mts';
import { hostForm } from './host.mts';
import { DEFAULTS } from './layers.mts';
import { resolveConfig } from './resolve.mts';
import { OWNER_KEYS, PROJECT_KEYS, REPO_KEYS, USER_KEYS } from './setting-keys.mts';
import { ACTION_EFFECTS } from './settings-actions.mts';
import { ALERT_EFFECTS } from './settings-alerts.mts';
import { BRANCH_RULE_EFFECTS } from './settings-branch-rules.mts';
import { FLOW_EFFECTS } from './settings-flow.mts';
import { FEATURES, GUARD_EFFECTS } from './settings-guard.mts';
import { CHAT_EFFECTS } from './settings-chat.mts';
import { HOOK_EFFECTS } from './settings-hooks.mts';
import { MERGE_EFFECTS } from './settings-merge.mts';
import { agentModelsOf } from './settings-models.mts';
import { MONITOR_EFFECTS } from './settings-monitor.mts';
import { PROVIDER_EFFECTS } from './settings-providers.mts';
import { type Grades, ROLE_EFFECTS } from './settings-roles.mts';
import { RULES_EFFECTS } from './settings-rules.mts';
import { SESSION_EFFECTS } from './settings-session.mts';
import { ENTRY_FORMS, LOGIN, WATCH_EFFECTS } from './settings-watch.mts';
import { type Effect, entries, fields, keyed, named, Refused, REPOSITORY, type Schema } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The keys of each effect, as --schema labels them; features and repos carry the effects of what they hold.
const EFFECTS: Record<string, Effect[]> = {
  ...ROLE_EFFECTS, ...GUARD_EFFECTS, ...MONITOR_EFFECTS, ...MERGE_EFFECTS, ...BRANCH_RULE_EFFECTS, ...FLOW_EFFECTS, ...PROVIDER_EFFECTS, ...ALERT_EFFECTS, ...HOOK_EFFECTS, ...CHAT_EFFECTS, ...RULES_EFFECTS, ...SESSION_EFFECTS, ...WATCH_EFFECTS, ...ACTION_EFFECTS,
};

// Throws where a setting below node (at names it) has no title, its plain name, or the title of another in the same section. A setting is
// each key of an object's properties and of its allOf's, those of a map's entries too.
function checkTitles(schema: Schema, node: Schema, at: string): void {
  const ref = node['$ref'] as string | undefined;
  const target = ref === undefined ? node : ref.slice(2).split('/').reduce<Schema>((o, part) => o[part] as Schema, schema);
  const settings = Object.assign({}, ...((target['allOf'] ?? []) as Schema[]).map((part) => part['properties']), target['properties']) as Record<string, Schema>;
  const taken = new Map<string, string>();
  for (const [key, setting] of entries(settings) as [string, Schema][]) {
    const title = setting['title'];
    if (typeof title !== 'string' || !title) throw new Refused(`--schema: ${at}${key} has no title`);
    const twin = taken.get(title);
    if (twin !== undefined) throw new Refused(`--schema: ${at}${key} has the title of ${at}${twin}, ${title}`);
    taken.set(title, key);
    checkTitles(schema, setting, `${at}${key}.`);
  }
  for (const entry of [...Object.values((target['patternProperties'] ?? {}) as Record<string, unknown>), target['additionalProperties']]) if (isObject(entry)) checkTitles(schema, entry, `${at}*.`);
}

// The JSON Schema --schema prints: every top-level key of USER_KEYS, REPO_KEYS and PROJECT_KEYS, and each features.<name>, with
// x-scopes, the layers cedarloom config set --scope writes it in, from those lists and FEATURES; x-on-only where a project config may
// only turn it on; x-effect from EFFECTS; and, where the project config takes it in another form, x-project, a reference to that form
// in cedarloom.schema.json, which $defs.project holds whole. Each key's own form is the user and local config's: never narrower than
// the loader's checks, it leaves some to them (a model and effort per agent, a scorer's name), and a write the form takes may still be
// refused. Defaults come from the loader's resolved defaults. x-host is the form of host.json, whose keys the scope host writes.
export function configSchema(): Schema {
  const d = resolveConfig({ project: null, skipUser: true });
  const defaults = readJson(DEFAULTS) as { models: Record<string, unknown>; grades: Grades };
  const project = JSON.parse(readFileSync(fileURLToPath(new URL('cedarloom.schema.json', import.meta.url)), 'utf8').replaceAll('"#/$defs/', '"#/$defs/project/$defs/')) as { properties: Record<string, Schema> } & Schema;
  const forms = settingForms(d, defaults.models);
  forms['repos'] = named('Settings per repository', keyed(REPOSITORY, fields(Object.fromEntries(REPO_KEYS.map((k) => [k, ENTRY_FORMS.repos[k] ?? forms[k] ?? {}])), 'A repository\'s settings.'), 'The local config: each repository\'s settings, by owner/repo.'));
  forms['owners'] = named('Settings per owner', keyed(LOGIN, fields(Object.fromEntries(OWNER_KEYS.map((k) => [k, ENTRY_FORMS.owners[k] ?? forms[k] ?? {}])), 'An owner\'s settings, for each of its repositories.'), 'The owner config: settings each repository of an owner takes, by login, under its repos entry.'));
  const effects: Record<string, Effect[]> = {
    ...EFFECTS,
    features: [...new Set(Object.keys(FEATURES).flatMap((k) => EFFECTS[`features.${k}`] ?? []))],
  };
  effects['repos'] = [...new Set(REPO_KEYS.flatMap((k) => effects[k] ?? []))];
  effects['owners'] = [...new Set(OWNER_KEYS.flatMap((k) => effects[k] ?? []))];
  const keys = [...new Set([...USER_KEYS, ...REPO_KEYS, ...PROJECT_KEYS])].filter((k) => k !== '$schema');
  const known = [...keys, ...Object.keys(FEATURES).map((k) => `features.${k}`)];
  for (const key of Object.keys(effects)) if (!known.includes(key)) throw new Refused(`--schema: EFFECTS names ${key}, which no layer takes`);
  const properties = Object.fromEntries(keys.map((key) => {
    const own = PROJECT_KEYS.includes(key) ? project.properties[key] : undefined;
    if (PROJECT_KEYS.includes(key) && !own) throw new Refused(`--schema: cedarloom.schema.json has no ${key}`);
    const form = USER_KEYS.includes(key) ? forms[key] : ENTRY_FORMS.repos[key] ?? { ...(own?.['title'] ? { title: own['title'] } : {}), $ref: `#/$defs/project/properties/${key}` };
    if (!form) throw new Refused(`--schema: no definition of ${key}`);
    return [key, {
      ...form,
      'x-scopes': [...(USER_KEYS.includes(key) ? ['user'] : []), ...(OWNER_KEYS.includes(key) ? ['owner'] : []), ...(REPO_KEYS.includes(key) ? ['local'] : []), ...(PROJECT_KEYS.includes(key) ? ['project'] : [])],
      ...(effects[key]?.length ? { 'x-effect': effects[key] } : {}),
      ...(own && (USER_KEYS.includes(key) || key in ENTRY_FORMS.repos) ? { 'x-project': { $ref: `#/$defs/project/properties/${key}` } } : {}),
    }];
  }));
  for (const key of Object.keys(forms)) if (!keys.includes(key)) throw new Refused(`--schema: a definition of ${key}, which no layer takes`);
  const defs = Object.fromEntries(Object.entries(project).filter(([k]) => !['$schema', '$id', 'title'].includes(k)));
  const host = hostForm();
  const schema: Schema = { $schema: project['$schema'], title: 'CedarLoom config', description: 'Every key of the user config, an owner\'s and a repository\'s section in it (owner, local) and the project config.', type: 'object', 'x-agents': agentModelsOf(defaults.grades), 'x-host': host, $defs: { project: defs }, properties };
  // The user config's forms, the project config's own and host.json's.
  checkTitles(schema, schema, '');
  checkTitles(schema, { $ref: '#/$defs/project' }, 'project config: ');
  checkTitles(schema, host, 'host.json: ');
  return schema;
}
