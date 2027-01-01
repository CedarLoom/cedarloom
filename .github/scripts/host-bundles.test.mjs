import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
  assert.deepEqual(source('.claude-plugin/marketplace.json'), [['cedarloom', './plugins/claude-code'], ['cedarloom-skills', './plugins/cedarloom-skills']]);
  assert.deepEqual(source('.agents/plugins/marketplace.json'), [['cedarloom', './plugins/codex'], ['cedarloom-skills', './plugins/cedarloom-skills']]);
  assert.deepEqual(source('.github/plugin/marketplace.json'), [['cedarloom', './plugins/copilot'], ['cedarloom-skills', './plugins/cedarloom-skills']]);
  assert.deepEqual(readdirSync(join(out, '.github'), { recursive: true }).sort(), ['plugin', 'plugin/marketplace.json']);
});

test('no host bundle holds what nothing reads at runtime', () => {
  // Read from disk: the file lists build returns skip LEFT_OUT themselves.
  for (const host of Object.keys(manifests)) {
    const files = readdirSync(join(out, 'plugins', host), { recursive: true });
    assert.deepEqual(files.filter((f) => /^(?:node_modules\/@cedarloom\/[^/]+\/)?(?:evals|schema|CHANGELOG\.md|src\/flow-template\.schema\.json)(?:\/|$)/.test(f)), [], host);
    assert.ok(files.includes('node_modules/@cedarloom/config/src/cedarloom.schema.json'), host);
  }
});

test('the Copilot bundle runs the guard on each tool the host file names', () => {
  const { hooks } = JSON.parse(readFileSync(join(out, 'plugins/copilot/copilot/hooks.json'), 'utf8'));
  assert.deepEqual(hooks.preToolUse.filter((h) => h.bash.includes('hooks/guard/guard.')).map((h) => h.matcher).sort(), [
    '^.+-.+$', '^apply_patch$', '^bash$', '^create$', '^dynamic_workflows_manage$', '^edit$', '^powershell$', '^run_dynamic_workflow$', '^stop_bash$', '^stop_powershell$', '^str_replace_editor$', '^task$', '^write_agent$', '^write_bash$', '^write_powershell$',
  ]);
});

test('the skills bundle runs each script on its own, without a node_modules folder', () => {
  const dir = join(out, 'plugins/cedarloom-skills');
  const files = readdirSync(dir, { recursive: true });
  for (const manifest of ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'plugin.json', 'package.json', 'hooks.json', 'hooks/claude-code.json', 'hooks/codex.json', 'com.github.copilot/hooks/hooks.json']) assert.ok(files.includes(manifest), manifest);
  assert.ok(!files.some((f) => f.endsWith('.mts') || f.split('/').includes('node_modules')));
  const scripts = files.filter((f) => f.endsWith('.mjs'));
  assert.equal(scripts.length, 11);
  for (const script of scripts) {
    const run = spawnSync(process.execPath, [join(dir, script), '--help'], { cwd: out, encoding: 'utf8' });
    assert.equal(run.status, 0, `${script}: ${run.stderr}`);
    // The help ends before the code, whose first comment names a source file.
    assert.doesNotMatch(run.stdout, /\.mts/, script);
  }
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

test('an Antigravity agent that names a model instead of a tier fails the check', () => {
  const dir = join(out, 'planted-antigravity');
  cpSync(join(out, 'plugins/antigravity'), dir, { recursive: true });
  assert.deepEqual(bundleProblems(dir, 'antigravity'), []);
  const agent = join(dir, 'agents/review.md');
  writeFileSync(agent, readFileSync(agent, 'utf8').replace(/^model: .*$/m, 'model: gemini-4-neon-high'));
  assert.deepEqual(bundleProblems(dir, 'antigravity'), ['agents/review.md: gemini-4-neon-high is no model tier of Antigravity, which skips the agent']);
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

test('a guard whose bundled code is gone refuses the call', () => {
  const dir = join(out, 'planted-guard');
  cpSync(join(out, 'plugins/claude-code'), dir, { recursive: true });
  rmSync(join(dir, 'hooks/shared'), { recursive: true });
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: out, hook_event_name: 'PreToolUse', session_id: 's' });
  const run = spawnSync(process.execPath, [join(dir, 'hooks/guard/guard.mjs')], { input, env: { PATH: process.env.PATH, HOME: out, XDG_STATE_HOME: join(out, 'state') }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /"permissionDecision":"deny".*\[guard-error\]/);
});

test('the built-in extensions run from a bundle only while the user config turns them on, an action only as granted, and not with a changed file', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'host-bundles-built-in-')));
  try {
    const plugin = join(home, 'plugin'), project = join(home, 'project'), bin = join(home, 'bin');
    cpSync(join(out, 'plugins/claude-code'), plugin, { recursive: true });
    for (const dir of [project, bin, join(home, '.config/cedarloom')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(bin, 'cswap'), '#!/bin/sh\necho "$@" >> "$HOME/ran"\n', { mode: 0o755 });
    const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_STATE_HOME: join(home, '.state') };
    const ext = (...args) => spawnSync(process.execPath, [join(plugin, 'node_modules/@cedarloom/extensions/src/ext.mjs'), ...args], { env, cwd: project, encoding: 'utf8' });
    const refused = (args, reason) => { const run = ext(...args); assert.equal(run.status, 1, run.stdout); assert.match(run.stderr, reason); };
    const boards = ['run', 'ponytail', 'boards'], limits = ['run', 'cswap', 'apply-limits'];
    const user = (doc) => writeFileSync(join(home, '.config/cedarloom/cedarloom.json'), JSON.stringify(doc));

    // Off by default, and a project config turns none on.
    refused(boards, /ponytail is off/);
    writeFileSync(join(project, 'cedarloom.json'), JSON.stringify({ features: { ponytail: true, cswap: true } }));
    refused(boards, /ponytail is off/);
    refused([...limits, '--confirm'], /cswap is off/);
    // A repository section that sets a switch refuses the whole user config.
    user({ repos: { 'example/project': { features: { ponytail: true } } } });
    refused(boards, /ponytail counts as off while the user config is refused/);

    user({ features: { ponytail: true, cswap: true } });
    const listed = JSON.parse(ext('list', '--json').stdout);
    assert.deepEqual(listed.map((e) => [e.id, e.builtIn, e.approved]), [['cswap', true, true], ['ponytail', true, true]]);
    const shown = ext(...boards);
    assert.equal(shown.status, 0, shown.stderr);
    assert.ok(Array.isArray(JSON.parse(shown.stdout).cards));

    // No approval, but a change still needs the owner's confirmation or grant.
    assert.equal(ext('set', 'cswap', 'weekly-limit', '80').status, 0);
    refused(limits, /only on the owner's confirmation/);
    assert.equal(existsSync(join(home, 'ran')), false);
    assert.equal(ext(...limits, '--confirm').status, 0);
    assert.equal(readFileSync(join(home, 'ran'), 'utf8'), 'config set autoswitch.weeklyThreshold 80\n');
    assert.equal(ext('grant', 'cswap', 'apply-limits').status, 0);
    assert.equal(ext(...limits).status, 0);

    // A changed, an added and a missing file each stop the extension, and only it.
    const folder = (id, path) => join(plugin, 'node_modules/@cedarloom', `extension-${id}`, path);
    const lib = readdirSync(folder('ponytail', 'lib'))[0];
    const whole = readFileSync(folder('ponytail', `lib/${lib}`), 'utf8');
    const damaged = /does not hold the files CedarLoom shipped/;
    writeFileSync(folder('ponytail', `lib/${lib}`), `${whole}\n`);
    refused(boards, damaged);
    assert.equal(ext(...limits).status, 0);
    writeFileSync(folder('ponytail', `lib/${lib}`), whole);
    writeFileSync(folder('ponytail', 'lib/added.mjs'), '');
    refused(boards, damaged);
    rmSync(folder('ponytail', 'lib/added.mjs'));
    assert.equal(ext(...boards).status, 0);

    // The files Claude Code keeps in a plugin folder a session has loaded stop nothing; any other file beside them does, and so does a link.
    const inUse = (name) => folder('ponytail', `plugin/.in_use/${name}`);
    mkdirSync(inUse(''));
    for (const name of ['78200', '20403.tmp.c51fe09c']) writeFileSync(inUse(name), '{"pid":78200,"procStart":"Sat Dec 26 05:53:21 2026"}');
    const beside = ext(...boards);
    assert.equal(beside.status, 0, beside.stderr);
    for (const path of ['plugin/.in_use/run.mjs', 'plugin/.in_use/78200.mjs', 'plugin/.in_use/1/SKILL.md', 'plugin/skills/added/SKILL.md', 'plugin/.mcp.json', 'lib/.in_use/78200']) {
      const file = folder('ponytail', path), made = mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '');
      refused(boards, damaged);
      rmSync(made ?? file, { recursive: true });
    }
    symlinkSync(folder('ponytail', 'lib'), inUse('78201'));
    refused(boards, /is no regular file/);
    rmSync(inUse('78201'));
    assert.equal(ext(...boards).status, 0);
    rmSync(folder('ponytail', 'plugin/hooks/hooks.json'));
    refused(boards, damaged);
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
