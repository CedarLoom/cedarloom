// Writes site/schema/, the schemas of the file formats a person writes that no loader reads as a schema: the user config, host.json, the
// flow chain, the extension manifest, the bench suite and the front matter of a scorer. Each is made from what its loader checks by. The
// site serves them beside cedarloom.json and flow-template.json under /schema/ (site/docs/file-formats.mdx), and contract-bump.mjs holds
// each to its version. A schema refuses no file its loader takes, but for a null in place of a key left out and a $schema that is no text;
// what it leaves to the loader stands in its description.
// Usage: node .github/scripts/format-schemas.mjs [--check]   (--check: exit 1 when a file differs or is extra)
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configSchema } from '../../packages/config/src/config-schema.mts';
import { hostForm } from '../../packages/config/src/host.mts';
import { CONTRACT, PROVIDER_CAPABILITIES } from '../../packages/contracts/src/manifest.mts';
import { EXTENSION_PROVIDER, ID, NAME, REPO_NAME } from '../../packages/contracts/src/names.mts';
import { AGENTS, HOSTS } from '../../packages/hosts/src/registry.mts';
import { RISKS } from '../../packages/shared/src/ranks.mts';
import { VARIANTS, VERSION } from '../../packages/watcher/src/bench-lines.mts';
import { ANY_AGENT, REFUSED } from '../../packages/watcher/src/bench-suite.mts';
import { reference } from './extension-docs.mjs';
import { pretty } from './skills-doc-config.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(root, 'site/schema');

const COMMENTS = { '^//': {} };
const version = { const: 1, description: 'The version of this form.' };
const text = (description) => ({ type: 'string', pattern: '\\S', description });
const matches = (re, description) => ({ type: 'string', pattern: re.source, ...(description && { description }) });
const list = (items, description, more) => ({ type: 'array', items, ...more, description });
const closed = (properties, required, more) => ({ type: 'object', additionalProperties: false, properties, required, ...more });
const cap = (description) => ({ type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, description });
// then holds where the key has one of values.
// oxlint-disable-next-line unicorn/no-thenable -- the keyword of JSON Schema
const where = (key, values, then) => ({ if: { properties: { [key]: { enum: values } }, required: [key] }, then });

// The user config's keys as cedarloom config schema gives them, without the x- keywords only its own readers know. An owner's or a
// repository's section takes the same form as the config itself, so it refers to that one.
function userConfig() {
  const { properties } = JSON.parse(JSON.stringify(configSchema()));
  const own = Object.fromEntries(Object.entries(properties).filter(([, form]) => form['x-scopes'].includes('user')));
  const plain = JSON.parse(JSON.stringify(own, (key, value) => (key.startsWith('x-') ? undefined : value)));
  for (const sections of [plain.owners, plain.repos]) {
    for (const [name, { properties: keys }] of Object.entries(sections.patternProperties)) {
      if (name === '^//') continue;
      for (const key of Object.keys(keys)) if (JSON.stringify(keys[key]) === JSON.stringify(plain[key])) keys[key] = { $ref: `#/properties/${key}` };
    }
  }
  return {
    title: 'CedarLoom user config',
    description: 'cedarloom.json in your config folder: your settings, those of an owner and those of a repository. The loader also checks what this schema does not state: the models and efforts each agent takes, and settings that contradict each other.',
    ...closed({ $schema: { type: 'string', description: 'The address of this schema, for editors.' }, ...plain }, [], { patternProperties: COMMENTS }),
  };
}

function host() {
  const { description, ...form } = JSON.parse(JSON.stringify(hostForm(), (key, value) => (key.startsWith('x-') ? undefined : value)));
  return { title: 'CedarLoom host.json', description: `${description} The watcher also checks what this schema cannot state: a line that stops more is never below the one that stops less, as cpu.hardPct against cpu.holdPct.`, ...form };
}

function chain() {
  const { $schema, id, name, description } = JSON.parse(readFileSync(join(root, 'packages/config/src/flow-template.schema.json'), 'utf8')).properties;
  return {
    title: 'CedarLoom flow chain',
    description: '<name>.chain.json: two or three flows that run one after another on the same work. The loader also checks what this schema cannot state: the id is the one the file name gives, no template has it, and each flow is a template that loads.',
    ...closed({
      $schema,
      schemaVersion: version,
      id: { ...id, description: 'The name of the chain in every command, the same as the file name. builtin/ is for the chains CedarLoom ships.' },
      name: { ...name, description: 'The name the app shows.' },
      description: { ...description, description: 'What the chain does.' },
      chain: list(id, 'The ids of the flows, in the order they run.', { minItems: 2, maxItems: 3, uniqueItems: true }),
    }, ['schemaVersion', 'id', 'name', 'description', 'chain']),
  };
}

function manifest() {
  const { slots, maxWhenValues, viewKinds, flowPoints, refreshMinutes: [soonest, latest], timeoutSeconds: [shortest, longest] } = CONTRACT;
  const bad = '\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}';
  const line = { type: 'string', maxLength: 300, pattern: `^(?=.*\\S)[^${bad}]+$` };
  const path = { type: 'string', pattern: `^(?![A-Za-z]:|/)(?!(?:.*/)?(?:\\.\\.?|\\.[Gg][Ii][Tt])?(?:/|$))[^\\\\${bad}]+$` };
  const schema = { type: 'object' }, name = matches(NAME);
  const slotOf = (fits) => ({ enum: Object.keys(slots).filter((slot) => fits(slots[slot])) });
  const values = {
    provider: { type: 'string', anyOf: [NAME, EXTENSION_PROVIDER].map((re) => ({ pattern: re.source })) },
    agent: name, vendor: name, status: name,
    repo: { ...matches(CONTRACT.repo), not: { pattern: '\\.\\.' } },
    risk: { enum: RISKS },
  };
  const when = Object.fromEntries(Object.keys(CONTRACT.when).map((key) => [key, { anyOf: [values[key], { type: 'array', items: values[key], minItems: 1, maxItems: maxWhenValues, uniqueItems: true }] }]));
  const forms = {
    schemaVersion: { const: 1 },
    id: { ...matches(ID), not: { const: 'builtin' } },
    version: matches(CONTRACT.version),
    name, description: line, output: schema, input: schema, schema, reply: schema, path, row: line, view: name, command: name,
    argv: { type: 'array', minItems: 1, prefixItems: [path], items: { type: 'string', pattern: '^[^\\0]*$' } },
    repos: { const: true },
    kind: { enum: viewKinds },
    refresh: { type: 'integer', minimum: soonest, maximum: latest },
    timeout: { type: 'integer', minimum: shortest, maximum: longest },
    when: { type: 'object', additionalProperties: false, patternProperties: COMMENTS, minProperties: 1, properties: when },
    title: line,
    scheme: { enum: CONTRACT.schemes },
    colors: {
      type: 'object',
      additionalProperties: false,
      patternProperties: COMMENTS,
      properties: Object.fromEntries(CONTRACT.colorTokens.map((token) => [token, matches(CONTRACT.color)])),
    },
    role: { enum: [...new Set(Object.values(slots).flatMap((slot) => slot.roles))] },
    capability: { enum: PROVIDER_CAPABILITIES },
    points: { type: 'array', items: { enum: flowPoints }, minItems: 1, uniqueItems: true },
    'views.slot': slotOf((slot) => slot.viewKinds.length),
    'actions.slot': slotOf(() => true),
    'settings.slot': slotOf((slot) => slot.settings),
  };
  const formOf = (key, point, { meaning, rule }) => {
    const form = forms[`${point}.${key}`] ?? forms[key];
    if (!form) throw new Error(`format-schemas.mjs: no form of the manifest's ${point ? `${point}.` : ''}${key}`);
    return { ...form, description: `${meaning}: ${rule}.` };
  };
  // What a slot takes beside it.
  const more = {
    views: { allOf: Object.entries(slots).filter(([, { viewKinds: kinds }]) => kinds.length && kinds.length < viewKinds.length).map(([slot, { viewKinds: kinds }]) => where('slot', [slot], { properties: { kind: { enum: kinds } } })) },
    actions: {
      oneOf: [{ required: ['view'] }, { required: ['slot'] }],
      dependentRequired: { when: ['slot'], role: ['slot'], reply: ['timeout'] },
      allOf: Object.entries(slots).map(([slot, { rowKey, roles, whenKeys }]) => where('slot', [slot], {
        properties: {
          when: whenKeys.length ? { propertyNames: { anyOf: [{ enum: whenKeys }, { pattern: '^//' }] } } : false,
          row: rowKey === null ? false : { const: rowKey },
          role: roles.length ? { enum: roles } : false,
        },
        ...(rowKey !== null && { required: ['row'] }),
      })),
    },
  };
  const { manifest: top, points } = reference();
  return {
    title: 'CedarLoom extension manifest',
    description: 'cedarloom-extension.json: what an extension adds to CedarLoom. The loader also checks what this schema cannot state: names are unique, a name of a command or view exists, and each JSON Schema in the file holds only the keywords CedarLoom takes and marks no secret but a reply.',
    ...closed({
      ...Object.fromEntries(top.map((row) => [row.key, formOf(row.key, '', row)])),
      ...Object.fromEntries(points.map(({ point, keys }) => [point, {
        type: 'array',
        items: closed(Object.fromEntries(keys.map((row) => [row.key, formOf(row.key, point, row)])), keys.filter(({ required }) => required).map(({ key }) => key), { patternProperties: COMMENTS, ...more[point] }),
      }])),
    }, top.map(({ key }) => key), { patternProperties: COMMENTS }),
  };
}

function suite() {
  const agent = { enum: AGENTS, description: 'The agent that runs the model.' };
  const model = text('A model, as a build candidate names it on that agent.');
  const effort = { type: 'string', description: 'An effort, as a build candidate names it on that agent.' };
  const refused = Object.fromEntries(REFUSED.map((path) => path.split('.')).map(([key, below]) => [key, below ? { properties: { [below]: false } } : false]));
  const configuration = closed({
    agent, model, effort,
    variant: { enum: VARIANTS, default: 'full', description: 'What of the harness is switched off.' },
    review: { ...closed({ agent, model, effort }, ['agent', 'model']), description: 'The one reviewer of its runs.' },
    version: matches(VERSION, 'The CedarLoom version its workers run: a release tag, a branch, a full commit id or pull/<n>.'),
    flow: { ...chain().properties.id, description: 'The flow its runs follow.' },
    settings: { $ref: 'user-config.json', properties: refused, propertyNames: { not: { pattern: '^//' } }, description: 'The settings its runs take in place of your user config\'s.' },
    tokenCap: cap('The token limit of its runs, in place of the suite\'s.'),
  }, ['agent', 'model'], {
    dependentSchemas: {
      flow: { properties: { variant: { const: 'full' }, version: false } },
      review: { properties: { variant: { not: { const: 'no-review' } } } },
    },
    ...where('agent', AGENTS.filter((name) => !HOSTS[name].workerSettings), { properties: { variant: { enum: ANY_AGENT }, version: false } }),
  });
  const task = closed({
    title: text('The task\'s name: owner/repo#n for an issue.'),
    heading: text('The issue\'s title.'),
    repo: matches(REPO_NAME, 'The task\'s owner/repo, else the one its title names.'),
    prompt: text('The task as the worker gets it.'),
    install: list(text('A shell command.'), 'Shell commands that prepare each clone.'),
    successCriteria: list(text('A shell command.'), 'The task\'s checks: a run solves it when each exits 0.', { minItems: 1 }),
    startingRepoRefs: list(text('A commit.'), 'The commit each run starts at.', { minItems: 1, maxItems: 1 }),
    mergeRef: text('The commit that solved the task.'),
    referencePaths: list({ type: 'string', pattern: '^(?!(?:[^]*/)?(?:\\.\\.?|\\.[Gg][Ii][Tt])?(?:/|$))[^\\\\\\0]+$' }, 'Files of mergeRef that grade a run, copied over its clone before the checks.'),
    tags: list({ type: 'string', pattern: `^(?:(?!risk:)[^]*\\S[^]*|risk:(?:${RISKS.join('|')}))$` }, 'Tags such as split:heldout and risk:high.'),
  }, ['title', 'prompt', 'successCriteria', 'startingRepoRefs'], { dependentRequired: { referencePaths: ['mergeRef'] } });
  return {
    title: 'CedarLoom bench suite',
    description: '<name>.json in a bench folder: the tasks the bench runs and the configurations it runs them in. The loader also checks what this schema cannot state: the model and effort fit the agent, no configuration or title comes twice, and settings hold no // comment at any depth.',
    ...closed({
      schemaVersion: version,
      name: text('The suite\'s name.'),
      configurations: list(configuration, 'The ways each task runs.', { minItems: 1 }),
      tasks: list(task, 'The changes to build.', { minItems: 1 }),
      risk: { enum: RISKS, description: 'The risk class of each task without a risk: tag.' },
      tokenCap: { ...cap('The tokens past which a run stops unsolved.'), default: 2_000_000 },
    }, ['schemaVersion', 'name', 'configurations', 'tasks']),
  };
}

function scorer() {
  const share = (maximum, description) => ({ type: 'number', minimum: 0, maximum, description });
  const scalar = ['string', 'number', 'boolean'];
  return {
    title: 'CedarLoom scorer front matter',
    description: 'The front matter of <slug>/scorer.md, as the JSON of its YAML. The loader also checks what this schema cannot state: label values differ, one score is at or above passingScore and one below it, and the rubric after the front matter is not empty.',
    ...closed({
      schemaVersion: version,
      name: text('The scorer\'s name.'),
      description: { type: ['string', 'null'], description: 'One line the judge reads beside the name.' },
      scopeMode: { type: 'string', pattern: '^task\\n*$', description: 'task: the scorer grades a whole finished job.' },
      labels: list(closed({
        value: { type: scalar, pattern: '\\S', description: 'The label\'s name, which the judge answers with.' },
        score: share(1, 'What the label is worth.'),
        description: { type: [...scalar, 'null'], description: 'What a job of this label looks like.' },
      }, ['value', 'score'], { patternProperties: { '^x-': { type: [...scalar, 'null'] } } }), 'The grades the judge picks from.', { minItems: 2 }),
      passingScore: share(1, 'A grade passes when its label\'s score is at or above it.'),
      samplingRate: { ...share(100, 'The percent of the picked jobs this scorer grades.'), default: 100 },
    }, ['schemaVersion', 'name', 'scopeMode', 'labels', 'passingScore'], { patternProperties: { '^x-': {} } }),
  };
}

const made = { 'user-config.json': userConfig, 'host.json': host, 'flow-chain.json': chain, 'extension-manifest.json': manifest, 'bench-suite.json': suite, 'scorer.json': scorer };
const want = new Map(Object.entries(made).map(([file, form]) => [file, `${pretty({ $schema: 'https://json-schema.org/draft/2020-12/schema', $id: `https://cedarloom.github.io/cedarloom/schema/${file}`, ...form() })}\n`]));
mkdirSync(OUT, { recursive: true });
const have = readdirSync(OUT);
const stale = [...want].filter(([file, body]) => !have.includes(file) || readFileSync(join(OUT, file), 'utf8') !== body).map(([file]) => file);
const extra = have.filter((file) => !want.has(file));
if (process.argv.includes('--check')) {
  if (stale.length || extra.length) {
    console.error(`format-schemas: site/schema/ differs from what the loaders check by (${[...stale, ...extra].join(', ')}): run node .github/scripts/format-schemas.mjs and commit the result`);
    process.exit(1);
  }
} else {
  for (const file of stale) writeFileSync(join(OUT, file), want.get(file));
  for (const file of extra) rmSync(join(OUT, file));
}
