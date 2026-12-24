import assert from 'node:assert/strict';
import { test } from 'node:test';
import { awaited, builtRelease, constraintOf, onlyPin, plan, verdict } from './skills-pin.mjs';

const OLD = { version: '0.6.1', constraint: '~0.6.0' };
const RELEASE = { integrity: 'sha512-new==', node: '>=24' };
const NEXT = { integrity: 'sha512-next==', node: '>=26' };
const FILES = {
  'plugins/cedarloom/skills-version.json': '{\n  "version": "0.6.1",\n  "constraint": "~0.6.0"\n}\n',
  'plugins/cedarloom/.claude-plugin/plugin.json': '{"dependencies": [{"name": "cedarloom-skills", "version": "~0.6.0"}]}',
  'package.json': '{"devDependencies": {"@cedarloom/skills": "0.6.1", "x": "1"}}',
  'plugins/cedarloom/package.json': '{"dependencies": {"@cedarloom/skills": "0.6.1"}}',
  'cli/src/plugin.mts': "export const SKILLS_VERSION_DEFAULT = '0.6.1';\n",
  'pnpm-workspace.yaml': "minimumReleaseAgeExclude:\n  - '@cedarloom/skills@0.6.1'\n",
  'pnpm-lock.yaml': "      '@axe-core/playwright':\n        specifier: 0.6.1\n        version: 0.6.1\n      '@cedarloom/skills':\n        specifier: 0.6.1\n        version: 0.6.1\n\n  '@cedarloom/skills@0.6.1':\n    resolution: {integrity: sha512-old==}\n    engines: {node: '>=22'}\n\n  '@cedarloom/skills@0.6.1': {}\n",
  'README.md': 'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.6.1\\ncodex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.6.1\\nagy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.6.1\\nCedarLoom/cedarloom#stable stays\\n',
  'site/docs/index.mdx': 'run `/plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.6.1` and CedarLoom/skills#cedarloom-skills--v0.6.10 stays\\n',
  'site/docs/guides/your-first-change.mdx': 'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.6.1\\n',
  'cli/test/update.test.mts': "add CedarLoom/skills#cedarloom-skills--v0.6.1\nconstraint: '~0.6.0'\nbut ~0.5.0 and 10.6.12 stay\n",
};

test('skills pin: a release moves each pin file to its version, range and integrity, and nothing else', () => {
  const changed = plan((path) => FILES[path], OLD, '0.7.0', RELEASE);
  assert.deepEqual(changed, {
    'plugins/cedarloom/skills-version.json': '{\n  "version": "0.7.0",\n  "constraint": "~0.7.0"\n}\n',
    'plugins/cedarloom/.claude-plugin/plugin.json': '{"dependencies": [{"name": "cedarloom-skills", "version": "~0.7.0"}]}',
    'package.json': '{"devDependencies": {"@cedarloom/skills": "0.7.0", "x": "1"}}',
    'plugins/cedarloom/package.json': '{"dependencies": {"@cedarloom/skills": "0.7.0"}}',
    'cli/src/plugin.mts': "export const SKILLS_VERSION_DEFAULT = '0.7.0';\n",
    'pnpm-workspace.yaml': "minimumReleaseAgeExclude:\n  - '@cedarloom/skills@0.7.0'\n",
    'pnpm-lock.yaml': "      '@axe-core/playwright':\n        specifier: 0.6.1\n        version: 0.6.1\n      '@cedarloom/skills':\n        specifier: 0.7.0\n        version: 0.7.0\n\n  '@cedarloom/skills@0.7.0':\n    resolution: {integrity: sha512-new==}\n    engines: {node: '>=24'}\n\n  '@cedarloom/skills@0.7.0': {}\n",
    'README.md': 'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.7.0\\ncodex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.7.0\\nagy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.7.0\\nCedarLoom/cedarloom#stable stays\\n',
    'site/docs/index.mdx': 'run `/plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.7.0` and CedarLoom/skills#cedarloom-skills--v0.6.10 stays\\n',
    'site/docs/guides/your-first-change.mdx': 'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.7.0\\n',
    'cli/test/update.test.mts': "add CedarLoom/skills#cedarloom-skills--v0.7.0\nconstraint: '~0.7.0'\nbut ~0.5.0 and 10.6.12 stay\n",
  });
  assert.equal(constraintOf('0.12.3'), '~0.12.0');
  // The pin it wrote moves on to the next minor, and to a patch of its minor, as well.
  const files = (path) => changed[path];
  const minor = plan(files, { version: '0.7.0', constraint: '~0.7.0' }, '0.8.0', NEXT);
  assert.equal(minor['cli/test/update.test.mts'], "add CedarLoom/skills#cedarloom-skills--v0.8.0\nconstraint: '~0.8.0'\nbut ~0.5.0 and 10.6.12 stay\n");
  assert.equal(minor['pnpm-lock.yaml'].includes("'@axe-core/playwright':\n        specifier: 0.6.1"), true);
  assert.equal(plan(files, { version: '0.7.0', constraint: '~0.7.0' }, '0.7.1', NEXT)['cli/test/update.test.mts'], "add CedarLoom/skills#cedarloom-skills--v0.7.1\nconstraint: '~0.7.0'\nbut ~0.5.0 and 10.6.12 stay\n");
});

test('skills pin: a pin file in another shape fails the plan, naming the file', () => {
  assert.throws(() => plan((path) => (path === 'package.json' ? '{}' : FILES[path]), OLD, '0.7.0', RELEASE), /package\.json: the pin 0\.6\.1/);
});

test('skills pin: a change of the pin files alone is only the pin; any other file or no file is not', () => {
  assert.equal(onlyPin(['package.json', 'pnpm-lock.yaml']), true);
  assert.equal(onlyPin(['package.json', 'cli/src/plugin.mts', 'docs/development.md']), false);
  assert.equal(onlyPin([]), false);
});

test('skills pin: a pull request is the pin only with its planned files at a fresh base; missing or malformed head content is not', async () => {
  const PIN = 'plugins/cedarloom/skills-version.json';
  const base = { ...FILES, [PIN]: '{"package": "@cedarloom/skills", "version": "0.6.1", "constraint": "~0.6.0"}' };
  const old = { package: '@cedarloom/skills', version: '0.6.1', constraint: '~0.6.0' };
  const head = plan((path) => base[path], old, '0.7.0', RELEASE);
  const status = async (headFiles, moved = []) => (await verdict({
    changed: Object.keys(head), moved, readBase: (path) => base[path], readHead: async (path) => headFiles[path] ?? null, releaseOf: async () => RELEASE,
  })).status;
  assert.equal(await status(head), 0);
  assert.equal(await status(head, [PIN]), 1);
  assert.equal(await status({ ...head, [PIN]: '{' }), 1);
  assert.equal(await status({ ...head, [PIN]: undefined }), 1);
  assert.equal(await status({ ...head, 'pnpm-lock.yaml': undefined }), 1);
});

test('skills pin: a release npm lacks is asked for again until the wait runs out', async () => {
  const answers = [null, null, RELEASE];
  const pause = async () => {};
  assert.equal(await awaited(async () => answers.shift(), 15, pause), RELEASE);
  assert.equal(await awaited(async () => null, 15, pause), null);
});

test('skills pin: a release on npm is no release until the skills repository has its built tag', async () => {
  const pin = { repo: 'CedarLoom/skills', bundle: 'cedarloom-skills' };
  const tags = (...args) => (args.at(-1) === 'refs/tags/cedarloom-skills--v0.7.0' ? 'aff0\trefs/tags/cedarloom-skills--v0.7.0\n' : '');
  assert.equal(await builtRelease(pin, '0.7.0', tags, async () => RELEASE), RELEASE);
  assert.equal(await builtRelease(pin, '0.7.1', tags, async () => RELEASE), null);
});
