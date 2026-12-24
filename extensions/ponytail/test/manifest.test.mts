import assert from 'node:assert/strict';
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { PINNED_PONYTAIL_VERSION, PONYTAIL_PACKAGE_NAME } from '../plugin/hooks/resolve.mts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readJsonRecord(filePath: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
  if (!isRecord(parsed)) assert.fail(`${filePath} must be a JSON object`);
  return parsed;
}

function collectRegularFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = lstatSync(full);
    assert.equal(stat.isSymbolicLink(), false, `symbolic link not allowed in agentPlugin folder: ${full}`);
    if (stat.isDirectory()) {
      out.push(...collectRegularFiles(full));
    } else {
      assert.equal(stat.isFile(), true, `non-regular file in agentPlugin folder: ${full}`);
      out.push(full);
    }
  }
  return out;
}

await test('manifest, package.json and agent plugin versions and pinned dependency stay in sync', () => {
  const pkg = readJsonRecord('package.json');
  const manifest = readJsonRecord('cedarloom-extension.json');
  const plugin = readJsonRecord('plugin/.claude-plugin/plugin.json');

  assert.equal(manifest['id'], 'ponytail');
  assert.equal(manifest['version'], pkg['version']);
  assert.equal(plugin['version'], pkg['version']);

  const deps = pkg['dependencies'];
  if (!isRecord(deps)) assert.fail('package.json must declare dependencies');
  const pinned = deps[PONYTAIL_PACKAGE_NAME];
  assert.equal(pinned, PINNED_PONYTAIL_VERSION);
  assert.match(pinned, /^\d+\.\d+\.\d+$/, 'dependency must be pinned to an exact version');
});

await test('bin/ponytail.mts is executable and plugin folder contains regular files only', () => {
  const binStat = statSync('bin/ponytail.mts');
  assert.ok((binStat.mode & 0o111) !== 0, 'bin/ponytail.mts must be executable');

  const pluginFiles = collectRegularFiles('plugin');
  assert.ok(pluginFiles.includes(join('plugin', '.claude-plugin', 'plugin.json')));
  assert.ok(pluginFiles.includes(join('plugin', 'hooks', 'hooks.json')));
  assert.ok(pluginFiles.includes(join('plugin', 'hooks', 'resolve.mts')));
  assert.ok(pluginFiles.includes(join('plugin', 'hooks', 'run.mts')));
});
