import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '../src/config.mts';

// The settings of owner/repo under a user config and its cedarloom.json.
function resolved(user: object, project?: object) {
  const folder = mkdtempSync(join(tmpdir(), 'autonomy-project-')), home = mkdtempSync(join(tmpdir(), 'autonomy-home-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
  if (project) writeFileSync(join(folder, 'cedarloom.json'), JSON.stringify(project));
  return resolveConfig({ project: folder, repo: 'owner/repo', env: { HOME: home, XDG_CONFIG_HOME: home } });
}

// What each action answers per level, written out by hand: one letter per risk, low to critical, A asks the owner, N does it and notifies.
const LEVELS = ['none', 'low', 'medium', 'high', 'full'];
const TABLE = {
  questions:        ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  merge:            ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  sensitivePaths:   ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  closes:           ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  removals:         ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  cappedStop:       ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  dispatch:         ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  dependencies:     ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  configEdits:      ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  ready:            ['AAAA', 'NAAA', 'NNAA', 'NNNA', 'NNNN'],
  // The owner's at every level: only a row of autonomy.actions passes them.
  release:          ['AAAA', 'AAAA', 'AAAA', 'AAAA', 'AAAA'],
  plans:            ['AAAA', 'AAAA', 'AAAA', 'AAAA', 'AAAA'],
  ciPaths:          ['AAAA', 'AAAA', 'AAAA', 'AAAA', 'AAAA'],
  hookPaths:        ['AAAA', 'AAAA', 'AAAA', 'AAAA', 'AAAA'],
  gatePaths:        ['AAAA', 'AAAA', 'AAAA', 'AAAA', 'AAAA'],
  trustPaths:       ['AAAA', 'AAAA', 'AAAA', 'AAAA', 'AAAA'],
  providerPaths:    ['AAAA', 'AAAA', 'AAAA', 'AAAA', 'AAAA'],
  supplyChainPaths: ['AAAA', 'AAAA', 'AAAA', 'AAAA', 'AAAA'],
};

void test('autonomy: each action answers at each level and each risk as the table says', () => {
  for (const [i, level] of LEVELS.entries()) {
    const expected = Object.fromEntries(Object.entries(TABLE).map(([action, rows]) => {
      const [low, medium, high, critical] = rows[i]!.split('').map((letter) => (letter === 'A' ? 'ask' : 'notify'));
      return [action, { low, medium, high, critical }];
    }));
    assert.deepEqual(resolved({ autonomy: { level } }).answers, expected, level);
  }
});

void test('autonomy: a level under its name of before is refused with its name now, wherever a level stands', () => {
  const at = (level: string) => ({ autonomy: { level } });
  for (const [old, now] of [['always', 'none'], ['elevated', 'medium'], ['critical', 'high'], ['never', 'full']] as const) {
    const said = `must be one of none, low, medium, high, full; "${old}" is now "${now}"`;
    const inProject = now === 'full' ? '"never" is now "full", which is set only in the user config' : `must be one of none, low, medium, high; "${old}" is now "${now}"`;
    for (const [user, project, error] of [
      [at(old), undefined, `autonomy.level: ${said}`],
      [{ watch: { owners: { owner: at(old) } } }, undefined, `watch.owners["owner"].autonomy.level: ${said}`],
      [{ watch: { repos: { 'owner/repo': at(old) } } }, undefined, `watch.repos["owner/repo"].autonomy.level: ${said}`],
      [{}, at(old), `cedarloom.json: autonomy.level: ${inProject}`],
    ] as const) assert.throws(() => resolved(user, project), (e: Error) => e.message.includes(error), error);
  }
  for (const [user, project, command] of [
    [at('always'), undefined, 'cedarloom config set autonomy.level none'],
    [{ watch: { repos: { 'owner/repo': at('elevated') } } }, undefined, 'cedarloom config set watch.repos.owner/repo.autonomy.level medium'],
    [{}, at('critical'), 'cedarloom config set --scope project autonomy.level high'],
  ] as const) assert.throws(() => resolved(user, project), (e: Error) => e.message.includes(command), command);
});
