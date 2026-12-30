// The tables of the site's extension reference, read from the contract the code applies when the site builds (site/extension-plugin.ts),
// so the page cannot drift from it: the manifest's keys, the UI slots, the data of each view kind, the provider schemas and the limits.
// A key of the contract without a line in MEANING fails, here and in extension-docs.test.mjs.
// Usage: node .github/scripts/extension-docs.mjs   (prints the tables as JSON)
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';
import { CONTRACT, PROVIDER_CAPABILITIES } from '../../packages/contracts/src/manifest.mts';
import { MAX_DEPTH, MAX_NODES, MAX_SCHEMA_BYTES, MAX_UNIQUE_ITEMS, MAX_VALUE_DEPTH, METADATA_KEYS, VALIDATION_KEYS } from '../../packages/contracts/src/schema.mts';
import { MAX_MANIFEST_BYTES } from '../../packages/extensions/src/fetch.mts';
import { DEFAULT_MAX_OUTPUT_BYTES, DEFAULT_TIMEOUT_MS, EXT_ENV_ALLOWLIST, MAX_REPLY_BYTES } from '../../packages/extensions/src/run.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const json = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

// What each key does, in one line; its rule comes from the contract.
const DESCRIPTION = 'What it does, for the person who approves or uses it';
const ARGV = 'The program and its fixed arguments, started without a shell';
const OUTPUT = 'The JSON Schema its printed JSON must pass';
const NAME = 'Its name, unique in its list';
const MEANING = {
  schemaVersion: 'The version of the manifest\'s form',
  id: 'The name of the extension in every command',
  version: 'Your own version text, shown beside the commit',
  description: 'What the extension does, shown before approval and in the app',
  'commands.name': NAME,
  'commands.description': DESCRIPTION,
  'commands.argv': ARGV,
  'commands.output': OUTPUT,
  'commands.repos': 'Hands the program the repositories the watcher watches, as one JSON argument',
  'views.name': NAME,
  'views.kind': 'How the app draws the data',
  'views.command': 'The command whose output the view shows',
  'views.slot': 'The place on a page of the app; without it, the view gets a page of its own under Extensions',
  'views.refresh': 'Lets the watcher run the command on this interval, so the view opens at once',
  'actions.name': 'Its name, unique in its list and not the name of a command',
  'actions.description': DESCRIPTION,
  'actions.argv': ARGV,
  'actions.output': OUTPUT,
  'actions.view': 'The view the button belongs to; an action has either `view` or `slot`',
  'actions.slot': 'The place on a page of the app; an action has either `view` or `slot`',
  'actions.when': 'Shows the action only where each field matches; needs a `slot` that has `when` keys',
  'actions.input': 'The JSON Schema of the value the app asks for before the run',
  'actions.row': 'Puts the button on each row: the key column of the table view, or `id` in the slot `accounts.row`, where it is required',
  'actions.role': 'Where the button sits in an account row; only in `accounts.row`, each role once',
  'actions.timeout': 'Makes it a long-running action, which may run this long and reports while it runs',
  'actions.reply': 'The JSON Schema of each answer the action asks for while it runs; needs `timeout`',
  'settings.name': NAME,
  'settings.description': 'What the setting does, shown beside its field',
  'settings.schema': 'The JSON Schema a value must pass before it is stored; it may not mark a secret',
  'settings.slot': 'The place on a page of the app; without it, the setting is in Settings, Extensions',
  'providers.name': NAME,
  'providers.capability': 'What it provides',
  'providers.argv': `${ARGV}; the subcommand comes after them`,
  'agentPlugins.name': NAME,
  'agentPlugins.path': 'The folder of the agent plugin',
  'flows.name': 'The flow template `flows/<name>.flow.json`, whose id is `<extension id>/<name>`',
  'themes.name': NAME,
  'themes.title': 'What the list of themes calls it',
  'themes.scheme': 'Whether it is a light or a dark theme; a color it leaves out is that of Light or Dark',
  'themes.colors': `A color for each token it changes: ${CONTRACT.colorTokens.map((token) => `\`${token}\``).join(', ')}`,
  'checks.name': NAME,
  'checks.points': 'The flow points it may run at',
  'checks.argv': `${ARGV}; the path of the input file comes last`,
  'checks.output': `${OUTPUT}: a verdict, \`{"pass", "text"}\``,
};
const meaning = (key) => MEANING[key] ?? (() => { throw new Error(`extension-docs.mjs: MEANING has no line for ${key}`); })();
const plain = (rule) => rule.replace(/^must be /, '').replace(/^must /, '');

const code = (value) => JSON.stringify(value);
function typeOf(node) {
  if (node.const !== undefined) return code(node.const);
  if (node.enum) return node.enum.map(code).join(' or ');
  const forms = node.anyOf ?? node.oneOf;
  if (forms) return [...new Set(forms.map(typeOf))].join(' or ');
  if (node.type === 'array') return `list of ${typeOf(node.items ?? {})}`;
  return [node.type ?? 'any'].flat().join(' or ');
}
const LIMITS = { minimum: 'at least', maximum: 'at most', minLength: 'characters at least', maxLength: 'characters at most', minItems: 'entries at least', maxItems: 'entries at most', maxProperties: 'keys at most', pattern: 'matches', format: 'format' };
const limitsOf = (node) => Object.entries(LIMITS).filter(([key]) => node[key] !== undefined).map(([key, text]) => `${text} \`${node[key]}\``).join(', ');

// Every property below node, a path per row: a.b for a key, [] for an entry of a list, {key} for a key the program picks.
function fieldsOf(node, path = '') {
  const field = (name, sub, required) => {
    const at = path ? `${path}.${name}` : name;
    return [{ path: at, type: typeOf(sub), required, limits: limitsOf(sub), description: sub.description ?? '' }, ...fieldsOf(sub, at)];
  };
  return [
    ...Object.entries(node.properties ?? {}).flatMap(([name, sub]) => field(name, sub, (node.required ?? []).includes(name))),
    ...[...Object.values(node.patternProperties ?? {}), ...(typeof node.additionalProperties === 'object' ? [node.additionalProperties] : [])].flatMap((sub) => field('{key}', sub, false)),
    ...(node.items ? fieldsOf(node.items, `${path}[]`) : []),
    ...merged((node.anyOf ?? node.oneOf ?? []).map((sub) => fieldsOf(sub, path)).filter((fields) => fields.length)),
  ];
}
// The fields of alternative forms as one list: a field some form leaves out is optional.
const merged = (forms) => [...new Map(forms.flat().map((field) => [field.path, field])).values()]
  .map((field) => ({ ...field, required: forms.every((fields) => fields.some(({ path, required }) => path === field.path && required)) }));
// A schema as its alternative forms, one list of fields each.
const formsOf = (schema) => (schema.anyOf ?? schema.oneOf ?? [schema]).map((form) => fieldsOf(form));

/** The schema of the data each view kind draws, from the app's API description. */
export const viewSchemas = () => Object.fromEntries(json('app/packages/app/openapi.json').components.schemas.ExtensionViewData.oneOf.map(({ properties }) => [properties.kind.const, properties.data]));

/** The schemas of a provider capability, by `<subcommand>.input` and `<subcommand>.output`. */
export const providerSchemas = (capability) => json(`cli/contract/providers/${capability}.schema.json`).$defs;

const providers = () => PROVIDER_CAPABILITIES.map((capability) => {
  const $defs = providerSchemas(capability);
  return {
    capability,
    subcommands: [...new Set(Object.keys($defs).map((name) => name.split('.')[0]))].map((name) => ({
      name,
      input: $defs[`${name}.input`] ? formsOf($defs[`${name}.input`]) : null,
      output: formsOf($defs[`${name}.output`]),
    })),
  };
});

const kib = (bytes) => (bytes % (1 << 20) === 0 ? `${bytes >> 20} MiB` : `${bytes >> 10} KiB`);

/** Everything the reference page prints. */
export function reference() {
  return {
    manifest: Object.entries(CONTRACT.top).map(([key, rule]) => ({ key, required: true, rule: plain(rule), meaning: meaning(key) })),
    points: Object.entries(CONTRACT.points).map(([point, keys]) => ({ point, keys: keys.map(({ key, required, rule }) => ({ key, required, rule: plain(rule), meaning: meaning(`${point}.${key}`) })) })),
    slots: Object.entries(CONTRACT.slots).map(([slot, spec]) => ({ slot, ...spec })),
    when: Object.entries(CONTRACT.when).map(([key, rule]) => ({ key, rule: plain(rule) })),
    maxWhenValues: CONTRACT.maxWhenValues,
    views: Object.entries(viewSchemas()).map(([kind, schema]) => ({ kind, fields: fieldsOf(schema) })),
    providers: providers(),
    limits: [
      ['Time of one run', `${DEFAULT_TIMEOUT_MS / 1000} seconds, or the \`timeout\` of a long-running action`],
      ['Printed output of one run', kib(DEFAULT_MAX_OUTPUT_BYTES)],
      ['One reply to a long-running action', kib(MAX_REPLY_BYTES)],
      ['The manifest file', kib(MAX_MANIFEST_BYTES)],
      ['Environment variables the program gets', [...EXT_ENV_ALLOWLIST, 'GIT_TERMINAL_PROMPT'].map((name) => `\`${name}\``).join(', ')],
    ],
    schema: [
      ['Keywords that check a value', [...VALIDATION_KEYS].map((key) => `\`${key}\``).join(', ')],
      ['Keywords that describe', [...METADATA_KEYS].map((key) => `\`${key}\``).join(', ')],
      ['Size of one schema', `${kib(MAX_SCHEMA_BYTES)}, ${MAX_NODES} subschemas, ${MAX_DEPTH} levels`],
      ['Depth of a value', `${MAX_VALUE_DEPTH} levels`],
      ['`uniqueItems`', `needs items of a scalar type, or \`maxItems\` of at most ${MAX_UNIQUE_ITEMS}; not with \`prefixItems\``],
    ],
  };
}

if (isMain(import.meta.url)) console.log(JSON.stringify(reference()));
