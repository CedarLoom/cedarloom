import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  claudeDependencyPluginDirs,
  externalSkillRoots,
  resolveSkillFile,
  skillScript,
} from '../src/skills.mts';
import { loadExternalSkills } from '../src/external-skills.mts';

function writeSkill(pluginRoot: string, skillName: string) {
  const dir = join(pluginRoot, 'skills', skillName);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'SKILL.md');
  writeFileSync(file, `---\nname: ${skillName}\ndescription: test\n---\n`);
  return file;
}

// The homes of the hosts below root and a cedarloom plugin folder without the skills beside it.
function machine(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-skills-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    HOME: join(root, 'home'),
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    CODEX_HOME: join(root, 'codex'),
    ANTIGRAVITY_HOME: join(root, 'agy'),
    COPILOT_HOME: join(root, 'copilot'),
  };
  return { root, env, plugin: join(root, 'plugins', 'cedarloom') };
}

function claudeInstalls(env: { CLAUDE_CONFIG_DIR: string }, plugins: Record<string, unknown[]>) {
  mkdirSync(join(env.CLAUDE_CONFIG_DIR, 'plugins'), { recursive: true });
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins }));
}

test('skills: the folder beside the plugin comes first, then the install of each host from the cedarloom marketplace', (t) => {
  const { root, env, plugin } = machine(t);
  const old = join(root, 'old'), claude = join(root, 'claude-skills');
  writeSkill(old, 'shape');
  claudeInstalls(env, { 'cedarloom-skills@cedarloom-skills': [{ installPath: old }] });
  assert.equal(resolveSkillFile('shape', { env, plugin }), null);
  assert.deepEqual(claudeDependencyPluginDirs({ env, plugin }), []);

  // Codex: the newest version, a pre-release below its release and a local one above all.
  const codex = (version: string) => writeSkill(join(env.CODEX_HOME, 'plugins', 'cache', 'cedarloom', 'cedarloom-skills', version), 'shape');
  codex('0.5.0');
  const ten = codex('0.10.0');
  codex('0.10.0-beta.2');
  assert.equal(resolveSkillFile('shape', { env, plugin }), ten);
  const local = codex('local');
  assert.equal(resolveSkillFile('shape', { env, plugin }), local);

  const inClaude = writeSkill(claude, 'shape');
  claudeInstalls(env, { 'cedarloom-skills@cedarloom': [null, { installPath: claude }] });
  assert.equal(resolveSkillFile('shape', { env, plugin }), inClaude);
  assert.deepEqual(claudeDependencyPluginDirs({ env, plugin }), [claude]);

  const sibling = join(root, 'plugins', 'cedarloom-skills');
  const beside = writeSkill(sibling, 'shape');
  writeFileSync(join(sibling, 'package.json'), '{}');
  assert.equal(resolveSkillFile('shape', { env, plugin }), beside);
  assert.deepEqual(claudeDependencyPluginDirs({ env, plugin }), [sibling]);
  assert.deepEqual(externalSkillRoots({ env, plugin }).slice(0, 2), [realpathSync(sibling), realpathSync(claude)]);
  assert.equal(loadExternalSkills({ env, plugin }).root, sibling);
});

test('skills: Antigravity\'s and Copilot\'s installs are found', (t) => {
  const { env, plugin } = machine(t);
  const inCopilot = writeSkill(join(env.COPILOT_HOME, 'installed-plugins', 'cedarloom', 'cedarloom-skills'), 'shape');
  assert.equal(resolveSkillFile('shape', { env, plugin }), inCopilot);
  const inAntigravity = writeSkill(join(env.ANTIGRAVITY_HOME, 'plugins', 'cedarloom-skills'), 'shape');
  assert.equal(resolveSkillFile('shape', { env, plugin }), inAntigravity);
});

test('loadExternalSkills reads a quoted description with a colon and the flag that closes the model out', () => {
  const root = mkdtempSync(join(tmpdir(), 'external-skills-'));
  try {
    writeFileSync(join(root, 'package.json'), '{}');
    mkdirSync(join(root, 'skills', 'a'), { recursive: true });
    mkdirSync(join(root, 'skills', 'b'), { recursive: true });
    writeFileSync(join(root, 'skills', 'a', 'SKILL.md'), '---\nname: a\ndescription: "Does a: well. Use when asked."\ndisable-model-invocation: true\n---\n\nBody of a.\n');
    writeFileSync(join(root, 'skills', 'b', 'SKILL.md'), '---\nname: b\ndescription: >-\n  Does b\n  twice.\n---\nBody of b.\n');
    const { skills } = loadExternalSkills({ skillsDir: root });
    assert.deepEqual(skills.map(({ name, description, autoinvoke, content }) => ({ name, description, autoinvoke, content })), [
      { name: 'a', description: 'Does a: well. Use when asked.', autoinvoke: false, content: 'Body of a.\n' },
      { name: 'b', description: 'Does b twice.', autoinvoke: true, content: 'Body of b.\n' },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('loadExternalSkills keeps the body of a skill with empty front matter up to its own rule', () => {
  const root = mkdtempSync(join(tmpdir(), 'external-skills-'));
  try {
    writeFileSync(join(root, 'package.json'), '{}');
    mkdirSync(join(root, 'skills', 'c'), { recursive: true });
    writeFileSync(join(root, 'skills', 'c', 'SKILL.md'), '---\n---\nBefore.\n\n---\n\nAfter.\n');
    assert.equal(loadExternalSkills({ skillsDir: root }).skills[0]?.content, 'Before.\n\n---\n\nAfter.\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('skillScript: a checkout\'s .mts and a release\'s .mjs run under either name, and a script in neither form is missing', (t) => {
  const { root, env, plugin } = machine(t);
  const skillsDir = join(root, 'skills-plugin');
  writeSkill(skillsDir, 'kaizen');
  writeFileSync(join(skillsDir, 'package.json'), '{}');
  const scripts = join(skillsDir, 'skills', 'kaizen', 'scripts');
  mkdirSync(scripts);
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, plugin, skillsDir }), null);
  writeFileSync(join(scripts, 'mishap.mts'), '');
  assert.equal(skillScript('kaizen', 'mishap.mjs', { env, plugin, skillsDir }), join(scripts, 'mishap.mts'));
  rmSync(join(scripts, 'mishap.mts'));
  writeFileSync(join(scripts, 'mishap.mjs'), '');
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, plugin, skillsDir }), join(scripts, 'mishap.mjs'));
});
