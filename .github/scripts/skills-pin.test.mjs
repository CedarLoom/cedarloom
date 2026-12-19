import assert from 'node:assert/strict';
import { test } from 'node:test';
import { constraintOf, describe, onlyPin, plan } from './skills-pin.mjs';

const OLD = { version: '0.6.1', constraint: '~0.6.0' };
const INTEGRITY = 'sha512-new==';
const FILES = {
  'plugins/cedarloom/core/skills-version.json': '{\n  "version": "0.6.1",\n  "constraint": "~0.6.0"\n}\n',
  'plugins/cedarloom/.claude-plugin/plugin.json': '{"dependencies": [{"name": "cedarloom-skills", "version": "~0.6.0"}]}',
  'package.json': '{"devDependencies": {"@cedarloom/skills": "0.6.1", "x": "1"}}',
  'plugins/cedarloom/package.json': '{"dependencies": {"@cedarloom/skills": "0.6.1"}}',
  'cli/src/plugin.mts': "export const SKILLS_VERSION_DEFAULT = '0.6.1';\n",
  'pnpm-workspace.yaml': "minimumReleaseAgeExclude:\n  - '@cedarloom/skills@0.6.1'\n",
  'pnpm-lock.yaml': "      '@cedarloom/skills':\n        specifier: 0.6.1\n        version: 0.6.1\n\n  '@cedarloom/skills@0.6.1':\n    resolution: {integrity: sha512-old==}\n    engines: {node: '>=22'}\n\n  '@cedarloom/skills@0.6.1': {}\n",
  'cli/test/cli.test.mjs': "add CedarLoom/skills#v0.6.1\nconstraint: '~0.6.0'\nbut ~0.5.0 stays\n",
};

test('skills pin: a release moves each pin file to its version, range and integrity, and nothing else', () => {
  const changed = plan((path) => FILES[path], OLD, '0.7.0', INTEGRITY);
  assert.deepEqual(changed, {
    'plugins/cedarloom/core/skills-version.json': '{\n  "version": "0.7.0",\n  "constraint": "~0.7.0"\n}\n',
    'plugins/cedarloom/.claude-plugin/plugin.json': '{"dependencies": [{"name": "cedarloom-skills", "version": "~0.7.0"}]}',
    'package.json': '{"devDependencies": {"@cedarloom/skills": "0.7.0", "x": "1"}}',
    'plugins/cedarloom/package.json': '{"dependencies": {"@cedarloom/skills": "0.7.0"}}',
    'cli/src/plugin.mts': "export const SKILLS_VERSION_DEFAULT = '0.7.0';\n",
    'pnpm-workspace.yaml': "minimumReleaseAgeExclude:\n  - '@cedarloom/skills@0.7.0'\n",
    'pnpm-lock.yaml': "      '@cedarloom/skills':\n        specifier: 0.7.0\n        version: 0.7.0\n\n  '@cedarloom/skills@0.7.0':\n    resolution: {integrity: sha512-new==}\n    engines: {node: '>=22'}\n\n  '@cedarloom/skills@0.7.0': {}\n",
    'cli/test/cli.test.mjs': "add CedarLoom/skills#v0.7.0\nconstraint: '~0.7.0'\nbut ~0.5.0 stays\n",
  });
  assert.equal(constraintOf('0.12.3'), '~0.12.0');
});

test('skills pin: a pin file in another shape fails the plan, naming the file', () => {
  assert.throws(() => plan((path) => (path === 'package.json' ? '{}' : FILES[path]), OLD, '0.7.0', INTEGRITY), /package\.json: the pin 0\.6\.1/);
});

test('skills pin: a change of the pin files alone is only the pin; any other file or no file is not', () => {
  assert.equal(onlyPin(['package.json', 'pnpm-lock.yaml']), true);
  assert.equal(onlyPin(['package.json', 'cli/src/plugin.mts', 'README.md']), false);
  assert.equal(onlyPin([]), false);
});

test('skills pin: the pull request is titled by the new range, a breaking fix of the plugin', () => {
  assert.equal(describe('0.7.0', '~0.7.0').title, 'fix(plugin)!: require cedarloom-skills ~0.7.0');
});
