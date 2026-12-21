import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  claudeDependencyPluginDirs,
  externalSkillRoots,
  resolveSkillFile,
  skillScript,
  skillsVersion,
} from '../core/skills.mts';
import { loadExternalSkills } from '../core/external-skills.mts';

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
    assert.equal(loadExternalSkills({ skillsDir: root }).skills[0].content, 'Before.\n\n---\n\nAfter.\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// A skills package with the kaizen skill and its script, as a host plugin install, a CEDARLOOM_SKILLS_DIR or a node_modules package has it.
function writePackage(root, version = '9.9.9') {
  writeSkill(root, 'kaizen');
  mkdirSync(join(root, 'skills', 'kaizen', 'scripts', 'lib'), { recursive: true });
  writeFileSync(join(root, 'skills', 'kaizen', 'scripts', 'mishap.mts'), 'export {};\n');
  writeFileSync(join(root, 'skills', 'kaizen', 'scripts', 'lib', 'git.mts'), 'export {};\n');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version }));
  return join(root, 'skills', 'kaizen', 'scripts', 'mishap.mts');
}

test('skillScript: a host plugin install and CEDARLOOM_SKILLS_DIR run in place, a node_modules package from a copy in the state folder, and none installed gives null', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-skill-script-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...emptyEnv(root), XDG_STATE_HOME: join(root, 'state') };
  const startDir = join(root, 'empty-start');
  mkdirSync(startDir, { recursive: true });
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), null);

  // OpenCode: the package only under node_modules; the copy holds the scripts folder whole and is made once.
  // As pnpm lays it out: a symlink to a folder of the package store.
  const store = join(root, 'store', 'skills');
  writePackage(store);
  mkdirSync(join(startDir, 'node_modules', '@cedarloom'), { recursive: true });
  symlinkSync(store, join(startDir, 'node_modules', '@cedarloom', 'skills'));
  const [copied] = [skillScript('kaizen', 'mishap.mts', { env, startDir })];
  const copy = join(dirname(dirname(copied)), 'scripts');
  assert.match(copied, /state\/cedarloom\/skills\/9\.9\.9-[0-9a-f]{8}\/kaizen\/scripts\/mishap\.mts$/);
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), copied);
  assert.equal(readFileSync(join(copy, 'lib', 'git.mts'), 'utf8'), 'export {};\n');
  writeFileSync(join(copy, 'marker'), '');
  skillScript('kaizen', 'mishap.mts', { env, startDir });
  assert.equal(existsSync(join(copy, 'marker')), true);
  assert.equal(skillScript('kaizen', 'absent.mts', { env, startDir }), null);
  // A skill without a scripts folder gives null and leaves no copy; a copy that lost its script is made again.
  writeSkill(store, 'research');
  assert.equal(skillScript('research', 'x.mts', { env, startDir }), null);
  assert.equal(existsSync(join(dirname(dirname(copy)), 'research')), false);
  rmSync(join(copy, 'mishap.mts'));
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), copied);
  assert.equal(existsSync(copied), true);

  // A Claude Code host plugin install comes before node_modules and runs in place.
  const claude = join(root, 'claude-cedarloom-skills');
  writePackage(claude);
  mkdirSync(join(env.CLAUDE_CONFIG_DIR, 'plugins'), { recursive: true });
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'cedarloom-skills@cedarloom-skills': [{ installPath: claude }] } }));
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir }), join(claude, 'skills', 'kaizen', 'scripts', 'mishap.mts'));

  // An explicit folder is authoritative and runs in place.
  const explicit = join(root, 'explicit');
  writePackage(explicit);
  assert.equal(skillScript('kaizen', 'mishap.mts', { env, startDir, skillsDir: explicit }), join(explicit, 'skills', 'kaizen', 'scripts', 'mishap.mts'));
});
