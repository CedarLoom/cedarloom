import assert from 'node:assert/strict';
import { test } from 'node:test';
import { report, satisfies } from '../skills/setup/scripts/detect.mts';

const programs = { claude: true, codex: false, agy: true, opencode: false, copilot: false, podman: false, docker: false, devcontainer: false, srt: false, gh: true, glab: false, tea: false, fj: false, az: false };
const config = { repo: 'acme/app', sandbox: 'none', providers: { repository: 'github', issues: 'github' }, reviewBots: [], rules: true, rulesExtra: false };
const facts = (over = {}) => ({
  node: '24.5.0', execPath: '/usr/local/bin/node', plugin: '0.46.0', ranges: { cli: '>=22.18.0 <23 || >=24.3.0', app: '>=26' }, cli: '0.46.0', app: '0.21.0', appLatest: '0.21.0',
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

test('setup detect: a range in another form, or a partial bound npm reads as a range, is unknown, not a guess', () => {
  assert.equal(satisfies('24.0.0', '24.x'), null);
  assert.equal(satisfies('22.18.0', '~22'), null);
  assert.equal(satisfies('22.5.0', '>22'), null);
  assert.equal(satisfies('24.0.0', '>=22 || 24.x'), true);
});

test('setup detect: Node.js below the command range is installed by the first version manager found, or updated by the one that owns it', () => {
  const low = { node: '22.10.0' };
  assert.equal(report(facts({ ...low, managers: ['mise', 'brew'] })).node.install, 'mise use --global node@lts');
  assert.equal(report(facts({ ...low, managers: ['mise', 'brew'], execPath: '/opt/homebrew/Cellar/node/22.10.0/bin/node' })).node.install, 'brew upgrade node');
  assert.equal(report(facts({ ...low, managers: ['brew'], execPath: '/opt/homebrew/Cellar/node@22/22.10.0/bin/node' })).node.install, 'brew upgrade node@22');
  assert.equal(report(facts(low)).node.install, 'https://nodejs.org/en/download');
  assert.equal(report(facts({ ...low, ranges: { cli: null, app: null } })).node.install, undefined);
});

test('setup detect: Node.js below the app range alone is the app\'s need, not a Node.js install', () => {
  const r = report(facts({ managers: ['fnm'] }));
  assert.deepEqual(r.node.meets, { cli: true, app: false });
  assert.equal(r.node.install, undefined);
  assert.equal(r.app.nodeInstall, 'fnm install --lts && fnm default lts-latest');
});

test('setup detect: the cedarloom command is installed at the plugin version, a newer one updates the plugin', () => {
  assert.equal(report(facts({ cli: null })).cli.install, 'npm install --global @cedarloom/cli@0.46.0');
  assert.equal(report(facts({ cli: '0.44.0' })).cli.install, 'npm install --global @cedarloom/cli@0.46.0');
  assert.equal(report(facts({ cli: '0.47.0' })).cli.install, 'cedarloom update');
  assert.equal(report(facts()).cli.install, undefined);
});

test('setup detect: a missing or outdated app is offered at npm\'s newest version; agents carry the names setup --agents takes', () => {
  assert.equal(report(facts({ app: null })).app.install, 'npm install --global @cedarloom/app@0.21.0');
  assert.equal(report(facts({ app: '0.20.3' })).app.install, 'npm install --global @cedarloom/app@0.21.0');
  assert.equal(report(facts({ app: null, appLatest: null })).app.install, 'npm install --global @cedarloom/app');
  assert.equal(report(facts()).app.install, undefined);
  assert.deepEqual(report(facts()).agents, { claude: true, codex: false, antigravity: true, opencode: false, copilot: false });
});

test('setup detect: a config the loader refuses is reported, not guessed', () => {
  const r = report(facts({ config: { error: 'cedarloom.json: not valid JSON' } }));
  assert.equal(r.configError, 'cedarloom.json: not valid JSON');
  assert.equal(r.sandbox, null);
  assert.equal(r.tracker, null);
});
