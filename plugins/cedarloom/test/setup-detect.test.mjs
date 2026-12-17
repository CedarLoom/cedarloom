import assert from 'node:assert/strict';
import { test } from 'node:test';
import { report, satisfies } from '../skills/setup/scripts/detect.mts';

const programs = { claude: true, codex: false, agy: false, opencode: false, podman: false, docker: false, devcontainer: false, srt: false, gh: true, glab: false, tea: false, fj: false, az: false };
const config = { repo: 'acme/app', sandbox: 'none', providers: { repository: 'github', issues: 'github' }, reviewBots: [], rules: true, rulesExtra: false };
const facts = (over = {}) => ({
  node: '24.5.0', plugin: '0.46.0', ranges: { cli: '>=22.18.0 <23 || >=24.3.0', app: '>=26' }, cli: '0.46.0', app: '0.21.0',
  managers: [], programs, devcontainer: null, files: { 'AGENTS.md': false, 'CLAUDE.md': false, 'cedarloom.json': false, '.github/ISSUE_TEMPLATE': false, 'release-please-config.json': false }, config, ...over,
});

test('setup detect: npm ranges with ||, bounds, carets and tildes', () => {
  const cli = '>=22.18.0 <23 || >=24.3.0';
  assert.deepEqual(['22.17.9', '22.18.0', '23.1.0', '24.2.9', '24.3.0', '26.14.0'].map((v) => satisfies(v, cli)), [false, true, false, false, true, true]);
  assert.equal(satisfies('25.9.0', '>=26'), false);
  assert.equal(satisfies('26.0.0', '>=26'), true);
  assert.equal(satisfies('22.20.1', '^22.18.0'), true);
  assert.equal(satisfies('23.0.0', '^22.18.0'), false);
  assert.equal(satisfies('22.19.0', '~22.18.0'), false);
  assert.equal(satisfies('22.18.0', '22.18.0'), true);
});

test('setup detect: a range in another form is unknown, not a guess', () => {
  assert.equal(satisfies('24.0.0', '24.x'), null);
  assert.equal(satisfies('24.0.0', '>=22 || 24.x'), true);
});

test('setup detect: Node.js below the app range gets the first version manager found; offline ranges give no install', () => {
  const r = report(facts({ managers: ['mise', 'brew'] }));
  assert.deepEqual(r.node.meets, { cli: true, app: false });
  assert.equal(r.node.install, 'mise use --global node@lts');
  assert.equal(report(facts()).node.install, 'https://nodejs.org/en/download');
  assert.equal(report(facts({ ranges: { cli: null, app: null } })).node.install, undefined);
});

test('setup detect: the cedarloom command is installed at the plugin version, a newer one updates the plugin', () => {
  assert.equal(report(facts({ cli: null })).cli.install, 'npm install --global @cedarloom/cli@0.46.0');
  assert.equal(report(facts({ cli: '0.44.0' })).cli.install, 'npm install --global @cedarloom/cli@0.46.0');
  assert.equal(report(facts({ cli: '0.47.0' })).cli.install, 'cedarloom update');
  assert.equal(report(facts()).cli.install, undefined);
});

test('setup detect: a missing app is offered; a config the loader refuses is reported, not guessed', () => {
  assert.equal(report(facts({ app: null })).app.install, 'npm install --global @cedarloom/app');
  const r = report(facts({ config: { error: 'cedarloom.json: not valid JSON' } }));
  assert.equal(r.configError, 'cedarloom.json: not valid JSON');
  assert.equal(r.sandbox, null);
  assert.equal(r.tracker, null);
});
