import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  formatStepSkillBrief,
  resolveStepSkill,
  SkillNotFoundError,
  SkillResolutionError,
} from '../src/skill-resolve.mts';

function makeRoot(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-skill-res-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeSkill(baseDir: string, name: string, content: string) {
  const dir = join(baseDir, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), content);
}

test('skill-resolve: defaults omitted step.skill to workflow and resolves exact project > user > @cedarloom/skills > core precedence', (t) => {
  const root = makeRoot(t);
  const { CEDARLOOM_SKILLS_DIR: _drop, ...baseEnv } = process.env;
  const isolatedEnv = { ...baseEnv, HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'xdg') };

  // 1. Default omitted skill resolves core workflow/SKILL.md.
  const def = resolveStepSkill(undefined, { env: isolatedEnv, skillsDir: join(root, 'no-ext') });
  assert.equal(def.skill, 'workflow');
  assert.equal(def.layer, 'core');
  assert.match(def.sha256, /^[0-9a-f]{64}$/);
  assert.ok(def.content.length > 0);

  const brief = formatStepSkillBrief(def);
  assert.ok(brief.includes(`Step skill: ${def.skill}`));
  assert.ok(brief.includes('layer: core'));
  assert.ok(brief.includes(def.path));
  assert.ok(brief.includes(def.sha256.slice(0, 12)));

  // 2. Set up all four layers with a shared skill name "audit-flow" and prove strict precedence.
  const coreSkills = join(root, 'core-skills');
  const extPkgReal = join(root, 'pnpm-store', 'skills-pkg');
  const userSkills = join(root, 'user-skills');
  const projectRoot = join(root, 'project');
  const projectSkills = join(projectRoot, '.cedarloom', 'skills');

  writeSkill(coreSkills, 'audit-flow', '# core skill\n');
  mkdirSync(extPkgReal, { recursive: true });
  writeFileSync(join(extPkgReal, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '0.1.0' }));
  writeSkill(join(extPkgReal, 'skills'), 'audit-flow', '# external skill\n');

  // Simulate pnpm's symlinked node_modules/@cedarloom/skills package root.
  const workspace = join(root, 'ws');
  mkdirSync(join(workspace, 'node_modules', '@cedarloom'), { recursive: true });
  symlinkSync(extPkgReal, join(workspace, 'node_modules', '@cedarloom', 'skills'));

  // Only core present -> resolves core.
  const rCore = resolveStepSkill('audit-flow', {
    projectRoot,
    userSkillsDir: userSkills,
    skillsDir: join(root, 'missing-ext'),
    coreSkillsDir: coreSkills,
    env: isolatedEnv,
  });
  assert.equal(rCore.layer, 'core');
  assert.equal(rCore.content, '# core skill\n');

  // External (@cedarloom/skills via pnpm-symlinked node_modules) overrides core.
  const rExt = resolveStepSkill('audit-flow', {
    projectRoot,
    userSkillsDir: userSkills,
    startDir: workspace,
    coreSkillsDir: coreSkills,
    env: isolatedEnv,
  });
  assert.equal(rExt.layer, 'external');
  assert.equal(rExt.content, '# external skill\n');

  // User config skill overrides external and core.
  writeSkill(userSkills, 'audit-flow', '# user skill\n');
  const rUser = resolveStepSkill('audit-flow', {
    projectRoot,
    userSkillsDir: userSkills,
    startDir: workspace,
    coreSkillsDir: coreSkills,
    env: isolatedEnv,
  });
  assert.equal(rUser.layer, 'user');
  assert.equal(rUser.content, '# user skill\n');

  // Project .cedarloom/skills overrides user, external, and core.
  writeSkill(projectSkills, 'audit-flow', '# project skill\n');
  const rProj = resolveStepSkill('audit-flow', {
    projectRoot,
    userSkillsDir: userSkills,
    startDir: workspace,
    coreSkillsDir: coreSkills,
    env: isolatedEnv,
  });
  assert.equal(rProj.layer, 'project');
  assert.equal(rProj.content, '# project skill\n');
});

test('skill-resolve: fails closed on symlinks (including dangling and external internal symlinks) with zero silent fall-through', (t) => {
  const root = makeRoot(t);
  const { CEDARLOOM_SKILLS_DIR: _drop, ...baseEnv } = process.env;
  const isolatedEnv = { ...baseEnv, HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'xdg') };
  const outside = join(root, 'outside');
  mkdirSync(outside, { recursive: true });
  const outsideSkill = join(outside, 'SKILL.md');
  writeFileSync(outsideSkill, '# escaped\n');

  // Core always has a valid fallback so any silent fall-through would return layer: 'core' instead of throwing.
  const coreSkills = join(root, 'core-skills');
  writeSkill(coreSkills, 'workflow', '# core fallback\n');

  // 1. Symlinked project .cedarloom directory fails closed (no fall-through).
  const proj1 = join(root, 'proj-1');
  mkdirSync(proj1, { recursive: true });
  symlinkSync(outside, join(proj1, '.cedarloom'));
  assert.throws(
    () => resolveStepSkill('workflow', { projectRoot: proj1, userSkillsDir: join(root, 'u1'), skillsDir: join(root, 'e1'), coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );

  // 2. Symlinked project .cedarloom/skills/<skill> directory fails closed.
  const proj2 = join(root, 'proj-2');
  mkdirSync(join(proj2, '.cedarloom', 'skills'), { recursive: true });
  symlinkSync(outside, join(proj2, '.cedarloom', 'skills', 'workflow'));
  assert.throws(
    () => resolveStepSkill('workflow', { projectRoot: proj2, userSkillsDir: join(root, 'u2'), skillsDir: join(root, 'e2'), coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );

  // 3. Symlinked project SKILL.md (live target AND dangling target) fails closed without falling through to core.
  const proj3 = join(root, 'proj-3');
  mkdirSync(join(proj3, '.cedarloom', 'skills', 'workflow'), { recursive: true });
  symlinkSync(outsideSkill, join(proj3, '.cedarloom', 'skills', 'workflow', 'SKILL.md'));
  assert.throws(
    () => resolveStepSkill('workflow', { projectRoot: proj3, userSkillsDir: join(root, 'u3'), skillsDir: join(root, 'e3'), coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );

  const proj4 = join(root, 'proj-4');
  mkdirSync(join(proj4, '.cedarloom', 'skills', 'workflow'), { recursive: true });
  symlinkSync(join(outside, 'does-not-exist.md'), join(proj4, '.cedarloom', 'skills', 'workflow', 'SKILL.md'));
  assert.throws(
    () => resolveStepSkill('workflow', { projectRoot: proj4, userSkillsDir: join(root, 'u4'), skillsDir: join(root, 'e4'), coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );

  // 4. Symlinked user SKILL.md fails closed without falling through to core.
  const userSym = join(root, 'user-sym');
  mkdirSync(join(userSym, 'workflow'), { recursive: true });
  symlinkSync(outsideSkill, join(userSym, 'workflow', 'SKILL.md'));
  assert.throws(
    () => resolveStepSkill('workflow', { userSkillsDir: userSym, skillsDir: join(root, 'e5'), coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );

  // 5. Symlinked internal skills/ or SKILL.md inside @cedarloom/skills fails closed without falling through to core.
  const extSym = join(root, 'ext-sym');
  mkdirSync(extSym, { recursive: true });
  writeFileSync(join(extSym, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '0.1.0' }));
  symlinkSync(outside, join(extSym, 'skills'));
  assert.throws(
    () => resolveStepSkill('workflow', { userSkillsDir: join(root, 'u6'), skillsDir: extSym, coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );

  const extFileSym = join(root, 'ext-file-sym');
  mkdirSync(join(extFileSym, 'skills', 'workflow'), { recursive: true });
  writeFileSync(join(extFileSym, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '0.1.0' }));
  symlinkSync(outsideSkill, join(extFileSym, 'skills', 'workflow', 'SKILL.md'));
  assert.throws(
    () => resolveStepSkill('workflow', { userSkillsDir: join(root, 'u7'), skillsDir: extFileSym, coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );
});

test('skill-resolve: rejects invalid names, missing skills, directories, FIFOs and oversized SKILL.md', (t) => {
  const root = makeRoot(t);
  const { CEDARLOOM_SKILLS_DIR: _drop, ...baseEnv } = process.env;
  const isolatedEnv = { ...baseEnv, HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'xdg') };
  const coreSkills = join(root, 'core-skills');
  mkdirSync(coreSkills, { recursive: true });

  // Invalid names (avoiding literal two-parent-segment strings in test file).
  const traversal = ['..', 'escape'].join('/');
  for (const bad of ['', traversal, 'a/b', 'UpperCase', 'bad_name', '-leading']) {
    assert.throws(() => resolveStepSkill(bad, { userSkillsDir: join(root, 'u'), skillsDir: join(root, 'e'), coreSkillsDir: coreSkills, env: isolatedEnv }), SkillResolutionError);
  }

  // Missing skill throws SkillNotFoundError.
  assert.throws(
    () => resolveStepSkill('nonexistent-skill', { userSkillsDir: join(root, 'u'), skillsDir: join(root, 'e'), coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillNotFoundError,
  );

  // Directory at SKILL.md fails closed.
  const dirProj = join(root, 'dir-proj');
  mkdirSync(join(dirProj, '.cedarloom', 'skills', 'bad-dir', 'SKILL.md'), { recursive: true });
  assert.throws(
    () => resolveStepSkill('bad-dir', { projectRoot: dirProj, userSkillsDir: join(root, 'u'), skillsDir: join(root, 'e'), coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );

  // Oversized SKILL.md (> 256 KiB) fails closed.
  const bigProj = join(root, 'big-proj');
  writeSkill(join(bigProj, '.cedarloom', 'skills'), 'too-big', 'x'.repeat(256 * 1024 + 1));
  assert.throws(
    () => resolveStepSkill('too-big', { projectRoot: bigProj, userSkillsDir: join(root, 'u'), skillsDir: join(root, 'e'), coreSkillsDir: coreSkills, env: isolatedEnv }),
    SkillResolutionError,
  );

  // POSIX FIFO at SKILL.md fails closed immediately via O_NONBLOCK + fstatSync(fd).isFile() without hanging.
  if (process.platform !== 'win32') {
    const fifoProj = join(root, 'fifo-proj');
    const fifoDir = join(fifoProj, '.cedarloom', 'skills', 'fifo-skill');
    mkdirSync(fifoDir, { recursive: true });
    execFileSync('mkfifo', [join(fifoDir, 'SKILL.md')]);
    assert.throws(
      () => resolveStepSkill('fifo-skill', { projectRoot: fifoProj, userSkillsDir: join(root, 'u'), skillsDir: join(root, 'e'), coreSkillsDir: coreSkills, env: isolatedEnv }),
      SkillResolutionError,
    );
  }
});
