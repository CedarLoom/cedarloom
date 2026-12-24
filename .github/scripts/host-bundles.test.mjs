import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { build, bundleProblems } from './build.mjs';

const out = mkdtempSync(join(tmpdir(), 'host-bundles-'));
after(() => rmSync(out, { recursive: true, force: true }));
const written = await build({ out });
const manifests = { 'claude-code': '.claude-plugin/plugin.json', codex: '.codex-plugin/plugin.json', antigravity: '.antigravity-plugin/plugin.json', opencode: 'package.json', copilot: 'plugin.json' };

test('each host bundle holds its own manifest, hooks and agents and none of another host', () => {
  assert.deepEqual(Object.keys(written).sort(), ['antigravity', 'claude-code', 'codex', 'copilot', 'opencode']);
  for (const [host, files] of Object.entries(written)) {
    for (const [other, manifest] of Object.entries(manifests)) assert.equal(files.includes(manifest), other === host, `${host}: ${manifest}`);
    assert.equal(files.includes('hooks/claude-code.json'), host === 'claude-code', host);
    assert.equal(files.includes('hooks/codex.json'), host === 'codex', host);
    assert.equal(files.includes('hooks.json'), host === 'antigravity', host);
    assert.equal(files.includes('hooks/opencode.mjs'), host === 'opencode', host);
    assert.equal(files.includes('copilot/hooks.json'), host === 'copilot', host);
    assert.equal(files.includes('hooks/copilot.mjs'), host === 'copilot', host);
    assert.equal(files.some((f) => /^copilot\/agents\/[^/]+\.agent\.md$/.test(f)), host === 'copilot', host);
    assert.equal(files.some((f) => f.startsWith('claude-code/agents/')), host === 'claude-code', host);
    assert.equal(files.some((f) => f.startsWith('codex/agents/')), host === 'codex', host);
    assert.equal(files.some((f) => f.startsWith('opencode/agents/')), host === 'opencode', host);
    assert.ok(!files.some((f) => f.endsWith('.mts') || f.endsWith('.map') || f.startsWith('test/')), host);
    assert.ok(['LICENSE', 'THIRD_PARTY_LICENSES.md', 'README.md'].every((f) => files.includes(f)), host);
  }
  assert.ok(existsSync(join(out, 'sourcemaps/claude-code/hooks/config.mjs.map')));
  assert.ok(existsSync(join(out, 'sourcemaps/claude-code/node_modules/@cedarloom/hosts/src/registry.mjs.map')));
  // Each host's marketplace file names its own bundle, under the plugin's one name.
  const source = (path) => JSON.parse(readFileSync(join(out, path), 'utf8')).plugins.map((p) => [p.name, p.source.path ?? p.source]);
  assert.deepEqual(source('.claude-plugin/marketplace.json'), [['cedarloom', './plugins/claude-code']]);
  assert.deepEqual(source('.agents/plugins/marketplace.json'), [['cedarloom', './plugins/codex']]);
  assert.deepEqual(source('.github/plugin/marketplace.json'), [['cedarloom', './plugins/copilot']]);
  assert.deepEqual(readdirSync(join(out, '.github'), { recursive: true }).sort(), ['plugin', 'plugin/marketplace.json']);
});

test('a bundle with another host\'s hooks or agents, a source file or a path it lacks fails the check', () => {
  const dir = join(out, 'planted');
  cpSync(join(out, 'plugins/codex'), dir, { recursive: true });
  assert.deepEqual(bundleProblems(dir, 'codex'), []);
  mkdirSync(join(dir, 'opencode/agents'), { recursive: true });
  writeFileSync(join(dir, 'opencode/agents/cedarloom-review.md'), 'x');
  writeFileSync(join(dir, 'hooks.json'), '{}');
  writeFileSync(join(dir, 'hooks/extra.mts'), '');
  writeFileSync(join(dir, 'hooks/reads.mjs'), "import './gone.mjs';\n");
  rmSync(join(dir, 'node_modules/@cedarloom/hosts/src/claude.mjs'));
  assert.deepEqual(bundleProblems(dir, 'codex').sort(), [
    'hooks.json: a file of antigravity',
    'hooks/extra.mts: no bundle holds .mts sources or source maps',
    'hooks/reads.mjs: names ./gone.mjs, which the bundle lacks',
    'node_modules/@cedarloom/hosts/package.json: names src/claude.mjs, which the bundle lacks',
    'node_modules/@cedarloom/hosts/src/agent/claude.mjs: names ../claude.mjs, which the bundle lacks',
    'node_modules/@cedarloom/hosts/src/agent/installs.mjs: names ../claude.mjs, which the bundle lacks',
    'node_modules/@cedarloom/hosts/src/registry.mjs: names ./claude.mjs, which the bundle lacks',
    'opencode/agents/cedarloom-review.md: a file of opencode',
  ]);
});

test('a bundle runs its hooks, its session provider and its packages from its own folder', () => {
  const home = mkdtempSync(join(tmpdir(), 'host-bundles-home-'));
  try {
    const env = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_STATE_HOME: join(home, '.state') };
    const input = JSON.stringify({ tool_name: 'Read', tool_input: { file_path: join(home, 'x') }, cwd: home, hook_event_name: 'PreToolUse', session_id: 's' });
    for (const host of Object.keys(written)) {
      const run = spawnSync(process.execPath, [join(out, 'plugins', host, 'hooks/guard/guard.mjs')], { input, env, cwd: home, encoding: 'utf8' });
      assert.equal(run.status, 0, `${host}: ${run.stderr}`);
      for (const call of ['packages/providers/src/call.mts', join(out, 'plugins', host, 'node_modules/@cedarloom/providers/src/call.mjs')]) {
        const label = JSON.stringify({ ...JSON.parse(input), tool_name: 'Bash', tool_input: { command: `node ${call} issues addLabel` } });
        const judged = spawnSync(process.execPath, [join(out, 'plugins', host, 'hooks/guard/guard.mjs')], { input: label, env, cwd: home, encoding: 'utf8' });
        assert.match(judged.stdout, /"permissionDecision":"deny"/, `${host} ${call}: ${judged.stderr}`);
      }
      const session = spawnSync(process.execPath, [join(out, 'plugins', host, 'node_modules/@cedarloom/providers/src/session/run.mjs'), 'plain', 'capabilities', '--agent', 'claude'], { env, cwd: home, encoding: 'utf8' });
      assert.equal(JSON.parse(session.stdout).worktree, true, `${host}: ${session.stderr}`);
    }
    const help = spawnSync(process.execPath, [join(out, 'plugins/claude-code/skills/setup/scripts/detect.mjs'), '--help'], { env, cwd: home, encoding: 'utf8' });
    assert.match(help.stdout, /detect\.mjs/, help.stderr);
    const yaml = spawnSync(process.execPath, ['--input-type=module', '-e', "import { parse } from 'yaml'; console.log(parse('a: 1').a);"], { cwd: join(out, 'plugins/codex/hooks'), env, encoding: 'utf8' });
    assert.equal(yaml.stdout.trim(), '1', yaml.stderr);
    assert.ok(readdirSync(join(out, 'plugins/codex/node_modules/yaml/licenses')).length > 0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a bundle finds the plugin of another host\'s worker in that host\'s install', async () => {
  const home = mkdtempSync(join(tmpdir(), 'host-bundles-installs-'));
  try {
    const bundle = (host, path) => import(pathToFileURL(join(out, 'plugins', host, path)).href);
    const { hostPlugin } = await bundle('claude-code', 'node_modules/@cedarloom/hosts/src/agent/installs.mjs');
    const { hooksOff } = await bundle('claude-code', 'node_modules/@cedarloom/hosts/src/agent/opencode.mjs');
    const env = { HOME: home, CODEX_HOME: join(home, '.codex'), OPENCODE_CONFIG_DIR: join(home, 'opencode'), PATH: '' };
    assert.equal(realpathSync(hostPlugin('claude', env)), realpathSync(join(out, 'plugins/claude-code')));
    assert.equal(hostPlugin('codex', env), null);
    const codex = join(home, '.codex/plugins/cache/cedarloom/cedarloom/1.2.3');
    cpSync(join(out, 'plugins/codex'), codex, { recursive: true });
    assert.equal(hostPlugin('codex', env), codex);
    writeFileSync(join(codex, 'release.json'), JSON.stringify({ version: '1.2.3' }));
    assert.equal(hostPlugin('codex', env), null);
    mkdirSync(env.OPENCODE_CONFIG_DIR);
    const config = (folder) => writeFileSync(join(env.OPENCODE_CONFIG_DIR, 'opencode.json'), JSON.stringify({ plugins: [folder] }));
    config(join(out, 'plugins/claude-code'));
    assert.match(hooksOff(env) ?? '', /cedarloom setup/);
    config(join(out, 'plugins/opencode'));
    assert.equal(hooksOff(env), null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
