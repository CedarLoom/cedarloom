// Each published format schema (site/docs/file-formats.mdx) against its loader: both take the files this repository ships and the page's
// example, and both refuse a broken one.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { manifestErrors } from '@cedarloom/contracts/manifest';
import { readFrontMatter } from '@cedarloom/shared/front-matter';
import { suiteOf } from '@cedarloom/watcher/bench-suite';
import { scorerOf } from '../../monitor/src/scorer-file.mts';
import { resolveConfig, userErrors } from '../src/config.mts';
import { validateChain, validateFlowTemplate } from '../src/flow-schema.mts';
import type { FlowLayer } from '../src/flow-steps.mts';
import { parseHost } from '../src/host.mts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const PAGE = read('site/docs/file-formats.mdx');
const FLOWS = 'plugins/cedarloom/skills/workflow/assets/flows';
const inFlows = (suffix: string) => readdirSync(join(root, FLOWS)).filter((file) => file.endsWith(suffix)).map((file) => `${FLOWS}/${file}`);
const scratch = mkdtempSync(join(tmpdir(), 'cedarloom-formats-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const layerOf = (text: string): FlowLayer => {
  const prefix = /"id": "(\w+)\//.exec(text)?.[1];
  return prefix === undefined ? 'user' : prefix === 'builtin' ? 'builtin' : 'extension';
};
const none = (errors: string[]) => assert.deepEqual(errors, []);
// The object a scorer's schema reads: its front matter.
const frontMatter = (text: string) => {
  const found = readFrontMatter(text);
  assert.ok('data' in found);
  return found.data;
};

// By the heading of the page's section: the schema's file, the loader, which throws on a file it refuses, the shipped files, and the change
// that breaks the example.
type Kind = { schema: string; load: (text: string) => unknown; shipped: string[]; broken: [string, string]; data?: (text: string) => unknown };
const KINDS: Record<string, Kind> = {
  'Project config': {
    schema: 'packages/config/src/cedarloom.schema.json',
    load: (text) => {
      writeFileSync(join(scratch, 'cedarloom.json'), text);
      none(resolveConfig({ project: scratch, skipUser: true }).ignored);
    },
    shipped: ['cedarloom.json'],
    broken: ['"level": "medium"', '"level": "always"'],
  },
  'User config': { schema: 'site/schema/user-config.json', load: (text) => none(userErrors(JSON.parse(text))), shipped: [], broken: ['"maxWorkers": 4', '"maxWorkers": 0'] },
  'Limits of a computer': { schema: 'site/schema/host.json', load: parseHost, shipped: [], broken: ['"reservePct": 20', '"reservePct": 95'] },
  'Flow template': {
    schema: 'packages/config/src/flow-template.schema.json',
    load: (text) => validateFlowTemplate(JSON.parse(text), { layer: layerOf(text) }),
    shipped: [...inFlows('.flow.json'), 'extensions/ponytail/flows/audit.flow.json', 'extensions/ponytail/flows/review.flow.json'],
    broken: ['"kind": "script"', '"kind": "program"'],
  },
  'Flow chain': {
    schema: 'site/schema/flow-chain.json',
    load: (text) => validateChain(JSON.parse(text), layerOf(text)),
    shipped: inFlows('.chain.json'),
    broken: ['["builtin/shape", "builtin/implement-review"]', '["builtin/shape"]'],
  },
  'Extension manifest': {
    schema: 'site/schema/extension-manifest.json',
    load: (text) => none(manifestErrors(JSON.parse(text))),
    shipped: ['extensions/cswap/cedarloom-extension.json', 'extensions/ponytail/cedarloom-extension.json', 'site/extension-example/cedarloom-extension.json'],
    broken: ['"kind": "stat"', '"kind": "pie"'],
  },
  'Bench suite': {
    schema: 'site/schema/bench-suite.json',
    load: (text) => suiteOf(JSON.parse(text), 'default.json'),
    shipped: [],
    broken: ['"mergeRef"', '"mergedRef"'],
  },
  Scorer: {
    schema: 'site/schema/scorer.json',
    load: (text) => none(scorerOf('scorer.md', text).findings.map(({ message }) => message)),
    shipped: ['packages/monitor/src/scorers/verbosity/scorer.md', 'packages/monitor/src/scorers/redundant-tests/scorer.md'],
    broken: ['passingScore: 0.5', 'passingScore: 5'],
    data: frontMatter,
  },
};

const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false, strictTuples: false });
// A suite's settings refer to it.
ajv.addSchema(JSON.parse(read('site/schema/user-config.json')));

for (const [heading, { schema: path, load, shipped, broken: [from, to], data = JSON.parse }] of Object.entries(KINDS)) {
  test(`format schemas: ${heading}: the schema and the loader take each shipped file and the page's example, and refuse a broken one`, () => {
    const schema = JSON.parse(read(path)) as { $id: string };
    const fits = ajv.getSchema(schema.$id) ?? ajv.compile(schema);
    const example = new RegExp(`^## ${heading}\\n[^]*?^\`\`\`\\w+ title="[^"]+"\\n([^]*?)^\`\`\`$`, 'm').exec(PAGE)?.[1];
    assert.ok(example, `the page has no example under ${heading}`);
    assert.ok(PAGE.includes(`](${schema.$id}) |`), `the page's table has no ${schema.$id}`);
    for (const [name, text] of [['the example', example], ...shipped.map((file) => [file, read(file)])] as [string, string][]) {
      assert.ok(fits(data(text)), `${name}: ${ajv.errorsText(fits.errors)}`);
      assert.doesNotThrow(() => load(text), name);
    }
    const broken = example.replace(from, to);
    assert.notEqual(broken, example);
    assert.equal(fits(data(broken)), false, 'the schema takes the broken file');
    assert.throws(() => load(broken), 'the loader takes the broken file');
  });
}
