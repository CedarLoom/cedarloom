import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  claudeDependencyPluginDirs,
  externalSkillRoots,
  resolveSkillFile,
  skillScript,
  skillsVersion,
} from '../src/skills.mts';
import { loadExternalSkills } from '../src/external-skills.mts';

function writeSkill(pluginRoot: string, skillName: string) {
  const dir = join(pluginRoot, 'skills', skillName);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'SKILL.md');
  writeFileSync(file, `---\nname: ${skillName}\ndescription: test\n---\n`);
  return file;
}

function emptyEnv(root: string) {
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
      'cedarloom-skills@cedarloom-skills': [null, { installPath: claudeSkills }],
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

  const beside = (version: string) => writeSkill(join(codexEnv.CODEX_HOME, 'plugins', 'cache', 'cedarloom-skills', 'cedarloom-skills', version), 'shape');
  const codexTen = beside('0.10.0');
  beside('0.10.0-beta.2');
  assert.equal(resolveSkillFile('shape', { env: codexEnv, startDir }), codexTen);
  const codexLocal = beside('local');
  assert.equal(resolveSkillFile('shape', { env: codexEnv, startDir }), codexLocal);

  // Antigravity: plugins/cedarloom-skills resolves; legacy plugins/cedarloom-shape is ignored.
  const agyEnv = emptyEnv(join(root, 'agy-case'));
  writeSkill(join(agyEnv.ANTIGRAVITY_HOME, 'plugins', 'cedarloom-shape'), 'shape');
  assert.equal(resolveSkillFile('shape', { env: agyEnv, startDir }), null);

  const agyShape = writeSkill(join(agyEnv.ANTIGRAVITY_HOME, 'plugins', 'cedarloom-skills'), 'shape');
  assert.equal(resolveSkillFile('shape', { env: agyEnv, startDir }), agyShape);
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

// A skills package with the kaizen skill and its script, as the repository (.mts) or the published package (.mts and the built .mjs) has it.
function writePackage(root: string, built = false) {
  writeSkill(root, 'kaizen');
  const scripts = join(root, 'skills', 'kaizen', 'scripts');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, 'mishap.mts'), 'export {};\n');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '9.9.9' }));
  if (built) writeFileSync(join(scripts, 'mishap.mjs'), 'export {};\n');
  return scripts;
}

test('skillScript: the built .mjs comes first, a .mts runs only outside node_modules, and a script in neither form is missing', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-skill-script-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = emptyEnv(root);
  const startDir = join(root, 'empty-start');
  mkdirSync(startDir, { recursive: true });
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), null);

  // OpenCode with pnpm: node_modules/@cedarloom/skills links into node_modules/.pnpm, where Node runs no .mts.
  const store = join(startDir, 'node_modules', '.pnpm', '@cedarloom+skills@9.9.9', 'node_modules', '@cedarloom', 'skills');
  const scripts = writePackage(store);
  mkdirSync(join(startDir, 'node_modules', '@cedarloom'), { recursive: true });
  symlinkSync(store, join(startDir, 'node_modules', '@cedarloom', 'skills'));
  const linked = join(startDir, 'node_modules', '@cedarloom', 'skills', 'skills', 'kaizen', 'scripts');
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), null);
  writeFileSync(join(scripts, 'mishap.mjs'), 'export {};\n');
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), join(linked, 'mishap.mjs'));
  assert.equal(skillScript('kaizen', 'absent.mts', { env, startDir }), null);

  // A folder outside node_modules linked into the store has its real path there: the .mjs too.
  const outside = join(root, 'outside');
  symlinkSync(store, outside);
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir, skillsDir: outside }), join(outside, 'skills', 'kaizen', 'scripts', 'mishap.mjs'));

  // A Claude Code host plugin install comes before node_modules: its .mts under either name, its .mjs once it ships one.
  const claude = join(root, 'claude-cedarloom-skills');
  writePackage(claude);
  mkdirSync(join(env.CLAUDE_CONFIG_DIR, 'plugins'), { recursive: true });
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'cedarloom-skills@cedarloom-skills': [{ installPath: claude }] } }));
  const hosted = join(claude, 'skills', 'kaizen', 'scripts');
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), join(hosted, 'mishap.mts'));
  assert.equal(skillScript('kaizen', 'mishap.mjs', { env, startDir }), join(hosted, 'mishap.mts'));
  assert.equal(skillScript('kaizen', 'absent.mjs', { env, startDir }), null);
  writeFileSync(join(hosted, 'mishap.mjs'), 'export {};\n');
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), join(hosted, 'mishap.mjs'));
});
