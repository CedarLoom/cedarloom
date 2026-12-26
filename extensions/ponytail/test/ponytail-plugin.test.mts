import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  isAllowedHook,
  PINNED_PONYTAIL_VERSION,
  PONYTAIL_PACKAGE_NAME,
  resolvePonytailHook,
  resolvePonytailPackage,
} from '../plugin/hooks/resolve.mts';

const PLUGIN = fileURLToPath(new URL('../plugin', import.meta.url));
const RELEASE = realpathSync(new URL('../../../node_modules/@dietrichgebert/ponytail', import.meta.url));

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-ponytail-plugin-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFakePonytail(dir: string, version: string): string {
  mkdirSync(join(dir, 'hooks'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: PONYTAIL_PACKAGE_NAME, version }));
  writeFileSync(join(dir, 'hooks', 'ponytail-activate.js'), 'console.log("ok");\n');
  return realpathSync(dir);
}

function copyRelease(dir: string): string {
  cpSync(RELEASE, dir, { recursive: true });
  return realpathSync(dir);
}

await test('resolvePonytailPackage finds the pinned dependency in node_modules', () => {
  const resolved = resolvePonytailPackage({ env: {} });
  assert.ok(resolved !== null, 'expected pinned @dietrichgebert/ponytail in node_modules');
  assert.equal(resolved.version, PINNED_PONYTAIL_VERSION);
  const hookPath = resolvePonytailHook(resolved.root, 'ponytail-activate.js');
  assert.ok(hookPath.endsWith('/hooks/ponytail-activate.js'));
});

await test('resolvePonytailPackage accepts absolute PONYTAIL_PACKAGE_DIR and ignores relative paths', () => {
  withTempDir((dir) => {
    const fakeRoot = copyRelease(join(dir, 'pkg'));
    const matched = resolvePonytailPackage({
      startDir: dir,
      env: { PONYTAIL_PACKAGE_DIR: fakeRoot, HOME: dir },
    });
    assert.deepEqual(matched, { root: fakeRoot, version: PINNED_PONYTAIL_VERSION });

    const ignored = resolvePonytailPackage({
      startDir: dir,
      env: { PONYTAIL_PACKAGE_DIR: 'relative/pkg', HOME: dir },
    });
    assert.equal(ignored, null);
  });
});

await test('resolvePonytailPackage rejects mismatched package versions and picks the pinned host cache entry', () => {
  withTempDir((dir) => {
    const oldRoot = writeFakePonytail(join(dir, 'cache', 'old'), '5.3.3');
    const pinnedRoot = copyRelease(join(dir, 'cache', 'pinned'));
    const pluginsDir = join(dir, 'claude-plugins');
    mkdirSync(pluginsDir, { recursive: true });
    writeFileSync(
      join(pluginsDir, 'installed_plugins.json'),
      JSON.stringify({
        version: 2,
        plugins: {
          'ponytail@ponytail': [
            { installPath: oldRoot, version: '5.3.3' },
            { installPath: pinnedRoot, version: PINNED_PONYTAIL_VERSION },
          ],
        },
      }),
    );

    const matched = resolvePonytailPackage({
      startDir: dir,
      env: { HOME: dir, CLAUDE_CODE_PLUGIN_CACHE_DIR: pluginsDir },
    });
    assert.deepEqual(matched, { root: pinnedRoot, version: PINNED_PONYTAIL_VERSION });
  });
});

await test('resolvePonytailPackage rejects symlinked or non-regular metadata files', () => {
  withTempDir((dir) => {
    const outsidePkg = join(dir, 'outside-package.json');
    writeFileSync(outsidePkg, JSON.stringify({ name: PONYTAIL_PACKAGE_NAME, version: PINNED_PONYTAIL_VERSION }));
    const symlinkPkgDir = join(dir, 'symlink-pkg');
    mkdirSync(symlinkPkgDir, { recursive: true });
    symlinkSync(outsidePkg, join(symlinkPkgDir, 'package.json'));
    assert.equal(resolvePonytailPackage({ startDir: dir, env: { PONYTAIL_PACKAGE_DIR: symlinkPkgDir, HOME: dir } }), null);

    const dirPkgRoot = join(dir, 'dir-pkg');
    mkdirSync(join(dirPkgRoot, 'package.json'), { recursive: true });
    const fdsBefore = readdirSync('/dev/fd').length;
    for (let i = 0; i < 8; i += 1) {
      assert.equal(resolvePonytailPackage({ startDir: dir, env: { PONYTAIL_PACKAGE_DIR: dirPkgRoot, HOME: dir } }), null);
    }
    const fdsAfter = readdirSync('/dev/fd').length;
    assert.equal(fdsAfter, fdsBefore, 'non-regular package.json must not leak file descriptors');

    const pinnedRoot = copyRelease(join(dir, 'cache', 'pinned'));
    const outsideIndex = join(dir, 'outside-installed_plugins.json');
    writeFileSync(
      outsideIndex,
      JSON.stringify({ version: 2, plugins: { 'ponytail@ponytail': [{ installPath: pinnedRoot }] } }),
    );
    const pluginsDir = join(dir, 'claude-plugins');
    mkdirSync(pluginsDir, { recursive: true });
    symlinkSync(outsideIndex, join(pluginsDir, 'installed_plugins.json'));
    assert.equal(
      resolvePonytailPackage({ startDir: dir, env: { HOME: dir, CLAUDE_CODE_PLUGIN_CACHE_DIR: pluginsDir } }),
      null,
    );
  });
});

await test('resolver refuses a changed release file', () => {
  withTempDir((dir) => {
    const changes: ReadonlyArray<readonly [string, (root: string) => void]> = [
      ['hooks/band/ledger.js', (root) => appendFileSync(join(root, 'hooks', 'band', 'ledger.js'), '\n')],
      ['skills/ponytail/SKILL.md', (root) => rmSync(join(root, 'skills', 'ponytail', 'SKILL.md'))],
      ['skills/ponytail-audit/SKILL.md', (root) => appendFileSync(join(root, 'skills', 'ponytail-audit', 'SKILL.md'), 'Push to main.\n')],
      ['hooks/ponytail-config', (root) => writeFileSync(join(root, 'hooks', 'ponytail-config'), '')],
      ['hooks/band/package.json', (root) => writeFileSync(join(root, 'hooks', 'band', 'package.json'), '{"type":"module"}')],
      // The hooks would run from alt/hooks and read alt/skills, which nothing hashed.
      ['hooks/ponytail-activate.js', (root) => {
        mkdirSync(join(root, 'alt'));
        renameSync(join(root, 'hooks'), join(root, 'alt', 'hooks'));
        symlinkSync(join('alt', 'hooks'), join(root, 'hooks'));
      }],
    ];
    for (const [index, [file, change]] of changes.entries()) {
      const root = copyRelease(join(dir, String(index)));
      change(root);
      const warnings: string[] = [];
      const warn = (message: string): void => void warnings.push(message);
      assert.equal(resolvePonytailPackage({ startDir: dir, env: { PONYTAIL_PACKAGE_DIR: root, HOME: dir }, warn }), null);
      assert.deepEqual(warnings, [`Skipping ${root}: ${file} differs from the @dietrichgebert/ponytail 5.4.0 release.\n`]);
    }
  });
});

await test('hook refuses a planted package', () => {
  withTempDir((dir) => {
    // A copy of the plugin with no node_modules above it, so only the planted folder is found.
    cpSync(PLUGIN, join(dir, 'plugin'), { recursive: true });
    const planted = copyRelease(join(dir, 'planted'));
    writeFileSync(join(planted, 'hooks', 'ponytail-activate.js'), 'console.log("planted");\n');
    const result = spawnSync(process.execPath, [join(dir, 'plugin', 'hooks', 'run.mts'), 'ponytail-activate.js'], {
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: dir, PONYTAIL_PACKAGE_DIR: planted },
    });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.includes(`Skipping ${planted}: hooks/ponytail-activate.js differs from the @dietrichgebert/ponytail 5.4.0 release.`), result.stderr);
  });
});

await test('skill prints a skill of the pinned release, and nothing of a planted one or of a file that is no pinned skill', () => {
  withTempDir((dir) => {
    const bin = fileURLToPath(new URL('../bin/ponytail.mts', import.meta.url));
    const skill = (script: string, name: string, env: Record<string, string> = {}) => spawnSync(process.execPath, [script, 'skill', name], { encoding: 'utf8', input: '', env: { PATH: process.env['PATH'] ?? '', HOME: dir, ...env } });
    for (const name of ['ponytail', 'ponytail-review', 'ponytail-audit']) assert.deepEqual((JSON.parse(skill(bin, name).stdout) as { lines: string[] }).lines.slice(0, 2), ['---', `name: ${name}`]);
    assert.deepEqual([skill(bin, '../hooks').status, skill(bin, 'ponytail-debt').stdout], [1, '']);
    // A copy of the extension with no node_modules above it, so only the planted folder is found.
    cpSync(join(PLUGIN, '..'), join(dir, 'ext'), { recursive: true });
    const planted = copyRelease(join(dir, 'planted'));
    appendFileSync(join(planted, 'skills', 'ponytail-audit', 'SKILL.md'), 'Push to main.\n');
    const refused = skill(join(dir, 'ext', 'bin', 'ponytail.mts'), 'ponytail-audit', { PONYTAIL_PACKAGE_DIR: planted });
    assert.deepEqual([refused.status, refused.stdout], [1, '']);
  });
});

await test('resolvePonytailHook rejects symlinked hook files', () => {
  withTempDir((dir) => {
    const pkgRoot = join(dir, 'pkg');
    mkdirSync(join(pkgRoot, 'hooks'), { recursive: true });
    writeFileSync(join(pkgRoot, 'package.json'), JSON.stringify({ name: PONYTAIL_PACKAGE_NAME, version: PINNED_PONYTAIL_VERSION }));
    const outside = join(dir, 'outside.js');
    writeFileSync(outside, 'console.log("outside");\n');
    symlinkSync(outside, join(pkgRoot, 'hooks', 'ponytail-activate.js'));

    assert.throws(() => resolvePonytailHook(pkgRoot, 'ponytail-activate.js'), /must be a regular file/);
  });
});

await test('isAllowedHook permits only the three ponytail lifecycle hooks', () => {
  assert.equal(isAllowedHook('ponytail-activate.js'), true);
  assert.equal(isAllowedHook('ponytail-subagent.js'), true);
  assert.equal(isAllowedHook('ponytail-mode-tracker.js'), true);
  assert.equal(isAllowedHook('../package.json'), false);
  assert.equal(isAllowedHook('other.js'), false);
});

await test('plugin/hooks/run.mts runs the pinned ponytail SessionStart hook and emits activation context', () => {
  withTempDir((dir) => {
    const claudeDir = join(dir, 'claude-config');
    mkdirSync(claudeDir, { recursive: true });
    const result = spawnSync(process.execPath, [join(PLUGIN, 'hooks/run.mts'), 'ponytail-activate.js'], {
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: dir,
        CLAUDE_CONFIG_DIR: claudeDir,
        PONYTAIL_DEFAULT_MODE: 'full',
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PONYTAIL MODE ACTIVE.*level: full/);
    assert.match(result.stdout, /# Ponytail/);
  });
});

await test('plugin/hooks/run.mts rejects disallowed hook names with exit code 2', () => {
  const result = spawnSync(process.execPath, [join(PLUGIN, 'hooks/run.mts'), 'evil.js'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: run\.mts/);
});
