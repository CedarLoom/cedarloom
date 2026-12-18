import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  claudeDependencyPluginDirs,
  externalSkillRoots,
  resolveSkillFile,
  skillsVersion,
} from '../core/skills.mts';

function writeSkill(pluginRoot, skillName) {
  const dir = join(pluginRoot, 'skills', skillName);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'SKILL.md');
  writeFileSync(file, `---\nname: ${skillName}\ndescription: test\n---\n`);
  return file;
}

function emptyEnv(root) {
  return {
    HOME: join(root, 'home'),
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    CODEX_HOME: join(root, 'codex'),
    ANTIGRAVITY_HOME: join(root, 'agy'),
    COPILOT_HOME: join(root, 'copilot'),
  };
}

test('skills: resolves single cedarloom-skills root plugin across hosts and ignores legacy per-skill plugins', (t) => {
  const pin = skillsVersion();
  assert.equal(pin.bundle, 'cedarloom-skills');
  assert.equal(pin.marketplace, 'cedarloom-skills');
  assert.ok(pin.skills.includes('shape'));
  assert.ok(!pin.skills.includes('docket'));

  const root = mkdtempSync(join(tmpdir(), 'cedarloom-skills-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = emptyEnv(root);
  const startDir = join(root, 'empty-start');
  mkdirSync(startDir, { recursive: true });

  // Claude Code: cedarloom-skills@cedarloom-skills resolves; cedarloom-shape@cedarloom-skills does not.
  const claudeLegacy = join(root, 'claude-legacy');
  writeSkill(claudeLegacy, 'shape');
  const claudePlugins = join(env.CLAUDE_CONFIG_DIR, 'plugins');
  mkdirSync(claudePlugins, { recursive: true });
  writeFileSync(join(claudePlugins, 'installed_plugins.json'), JSON.stringify({
    plugins: {
      'cedarloom-shape@cedarloom-skills': [{ installPath: claudeLegacy }],
    },
  }));
  assert.equal(resolveSkillFile('shape', { env, startDir }), null);
  assert.deepEqual(claudeDependencyPluginDirs({ env }), []);

  const claudeSkills = join(root, 'claude-cedarloom-skills');
  const claudeShape = writeSkill(claudeSkills, 'shape');
  writeFileSync(join(claudePlugins, 'installed_plugins.json'), JSON.stringify({
    plugins: {
      'cedarloom-skills@cedarloom-skills': [{ installPath: claudeSkills }],
      'cedarloom-shape@cedarloom-skills': [{ installPath: claudeLegacy }],
    },
  }));
  assert.equal(resolveSkillFile('shape', { env, startDir }), claudeShape);
  assert.deepEqual(claudeDependencyPluginDirs({ env }), [claudeSkills]);
  assert.deepEqual(externalSkillRoots({ env, startDir }), [realpathSync(claudeSkills)]);

  // Codex: newest version under cache/cedarloom-skills/cedarloom-skills resolves; legacy cedarloom-shape is ignored.
  const codexEnv = emptyEnv(join(root, 'codex-case'));
  const codexLegacy = join(codexEnv.CODEX_HOME, 'plugins', 'cache', 'cedarloom-skills', 'cedarloom-shape', '0.2.0');
  writeSkill(codexLegacy, 'shape');
  assert.equal(resolveSkillFile('shape', { env: codexEnv, startDir }), null);

  const codexOld = join(codexEnv.CODEX_HOME, 'plugins', 'cache', 'cedarloom-skills', 'cedarloom-skills', '0.5.0');
  const codexNew = join(codexEnv.CODEX_HOME, 'plugins', 'cache', 'cedarloom-skills', 'cedarloom-skills', '0.5.1');
  writeSkill(codexOld, 'shape');
  const codexShape = writeSkill(codexNew, 'shape');
  assert.equal(resolveSkillFile('shape', { env: codexEnv, startDir }), codexShape);

  // Antigravity: plugins/cedarloom-skills resolves; legacy plugins/cedarloom-shape is ignored.
  const agyEnv = emptyEnv(join(root, 'agy-case'));
  writeSkill(join(agyEnv.ANTIGRAVITY_HOME, 'plugins', 'cedarloom-shape'), 'shape');
  assert.equal(resolveSkillFile('shape', { env: agyEnv, startDir }), null);

  const agyShape = writeSkill(join(agyEnv.ANTIGRAVITY_HOME, 'plugins', 'cedarloom-skills'), 'shape');
  assert.equal(resolveSkillFile('shape', { env: agyEnv, startDir }), agyShape);
});

test('config skills: the triggers and flows scripts refuse an invalid change with the command\'s message and print what they saved', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-config-skills-')));
  const plugin = fileURLToPath(new URL('..', import.meta.url));
  const version = JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')).version;
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: plugin, version }] } }));
  // The scripts run the cedarloom command from PATH: here the CLI of this checkout.
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'cedarloom'), `#!/bin/sh\nexec "${process.execPath}" "${fileURLToPath(new URL('../../../cli/src/cedarloom.mts', import.meta.url))}" "$@"\n`, { mode: 0o755 });
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data'), PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  const repo = join(home, 'repo');
  mkdirSync(repo);
  spawnSync('git', ['-C', repo, 'init', '-q']);
  const run = (script, args, input) => spawnSync(process.execPath, [join(plugin, 'skills', script), ...args], { cwd: repo, env, input, encoding: 'utf8' });

  const noTime = run('triggers/scripts/set.mts', ['nightly', '-'], JSON.stringify({ enabled: true, trigger: 'schedule', flow: 'builtin/default' }));
  assert.equal(noTime.status, 1);
  assert.match(noTime.stderr, /flow\.triggers\.nightly\.at: required for a trigger on schedule/);
  const nightly = run('triggers/scripts/set.mts', ['nightly', '-'], JSON.stringify({ enabled: true, trigger: 'schedule', at: 'daily 04:00', timezone: 'UTC', flow: 'builtin/default' }));
  assert.equal(nightly.status, 0, nightly.stderr);
  assert.deepEqual(Object.fromEntries(['name', 'layer', 'trigger', 'at', 'flow', 'flowName'].map((k) => [k, JSON.parse(nightly.stdout)[k]])), { name: 'nightly', layer: 'user', trigger: 'schedule', at: 'daily 04:00', flow: 'builtin/default', flowName: 'Default' });

  const flow = { schemaVersion: 1, id: 'quick', name: 'Quick', description: 'One read-only step.', entry: 'look', steps: [
    { id: 'look', kind: 'agent', writeAccess: 'read-only', role: 'triage', skill: 'workflow', transitions: { ok: 'done', fail: 'done' } },
    { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
  ] };
  const noEntry = run('flows/scripts/save.mts', ['-', '--expect', 'none'], JSON.stringify({ ...flow, entry: 'missing' }));
  assert.equal(noEntry.status, 1);
  assert.match(noEntry.stderr, /missing/);
  const saved = run('flows/scripts/save.mts', ['-', '--expect', 'none'], JSON.stringify(flow));
  assert.equal(saved.status, 0, saved.stderr);
  assert.deepEqual([JSON.parse(saved.stdout).id, JSON.parse(saved.stdout).previousPlanHash, JSON.parse(saved.stdout).file], ['quick', null, join(home, 'config', 'cedarloom', 'flows', 'quick.flow.json')]);

  const badRule = run('flows/scripts/save.mts', ['--select', '-'], JSON.stringify([{ when: { risk: ['urgent'] }, template: 'quick' }]));
  assert.equal(badRule.status, 1);
  assert.match(badRule.stderr, /flow\.select\[0\]\.when\.risk/);
  const rule = run('flows/scripts/save.mts', ['--select', '-'], JSON.stringify([{ when: { labels: ['docs'] }, template: 'quick' }]));
  assert.equal(rule.status, 0, rule.stderr);
  assert.deepEqual(JSON.parse(rule.stdout), [{ when: { labels: ['docs'] }, template: 'quick', layer: 'user' }]);
});
