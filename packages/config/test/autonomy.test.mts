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

void test('autonomy: the merge row alone decides what merges, and a project config only makes it stricter', () => {
  const merge = (user: object, project?: object) => { const { low, medium, high, critical } = resolved(user, project).answers.merge; return [low, medium, high, critical].map((a) => a[0]).join(''); };
  assert.equal(merge({}), 'aaaa');
  assert.equal(merge({ autonomy: { actions: { merge: 'notify' } } }), 'nnnn');
  assert.equal(merge({ autonomy: { level: 'full', actions: { merge: 'ask' } } }), 'aaaa');
  // A project cannot start or widen it, by its row or by its level.
  assert.equal(merge({}, { autonomy: { actions: { merge: 'notify' } } }), 'aaaa');
  assert.equal(merge({ autonomy: { level: 'low' } }, { autonomy: { level: 'high', actions: { merge: 'notify' } } }), 'naaa');
  assert.equal(merge({ autonomy: { level: 'full' } }, { autonomy: { actions: { merge: 'ask' } } }), 'aaaa');
  assert.equal(merge({ autonomy: { level: 'full' } }, { autonomy: { level: 'medium' } }), 'nnaa');
});

void test('autonomy: an action judged at one risk takes one answer in every scope, alone or beside its lists', () => {
  const block = [{ workflow: 'deploy.yml' }];
  const at = (user: object, project?: object) => { const { answers, scopes } = resolved(user, project); return [answers.removals.critical, answers.dispatch.critical, scopes.dispatch.block]; };
  const actions = { removals: 'notify', dispatch: { answer: 'allow', block } };
  assert.deepEqual(at({ autonomy: { actions } }), ['notify', 'allow', block]);
  assert.deepEqual(at({ autonomy: { level: 'mine', levels: { mine: actions } } }), ['notify', 'allow', block]);
  assert.deepEqual(at({ owners: { owner: { workMode: 'fix', autonomy: { actions } } } }), ['notify', 'allow', block]);
  assert.deepEqual(at({ repos: { 'owner/repo': { workMode: 'fix', autonomy: { actions } } } }), ['notify', 'allow', block]);
  assert.deepEqual(at({ autonomy: { level: 'full' } }, { autonomy: { actions: { removals: 'ask', dispatch: { answer: 'ask', block } } } }), ['ask', 'ask', block]);
  // The lists alone leave the answer to the layer below.
  assert.deepEqual(at({ autonomy: { level: 'full', actions: { dispatch: { block } } } }), ['notify', 'notify', block]);
});

void test('autonomy: an answer per risk of an action judged at one risk is refused with the line that keeps what it decided', () => {
  const refused = (path: string, user: object, project?: object) => {
    let said = '';
    assert.throws(() => resolved(user, project), (e: Error) => { said = e.message; return true; });
    const [, rest] = said.split(`${path}: takes one answer, not one per risk class, as it is always judged at `);
    return rest;
  };
  const top = (actions: object) => refused(`autonomy.actions.${Object.keys(actions)[0]}`, { autonomy: { actions } });
  assert.equal(top({ removals: { critical: 'notify' } }), 'critical; write "removals": "notify"');
  assert.equal(top({ plans: { high: 'notify', critical: 'ask' } }), 'high; write "plans": "notify"');
  assert.equal(top({ dispatch: { low: 'allow', critical: 'notify', block: [{ workflow: 'deploy.yml' }] } }), 'critical; write "dispatch": {"answer":"notify","block":[{"workflow":"deploy.yml"}]}');
  // Answers that were never read never become the one that counts.
  assert.equal(top({ removals: { low: 'allow', medium: 'allow', high: 'allow' } }), 'critical; leave "removals" out, as the answers here were never read, or write "removals": "<allow | notify | ask>"');
  assert.equal(top({ dispatch: { high: 'allow', block: [{ workflow: 'deploy.yml' }] } }), 'critical; write "dispatch": {"block":[{"workflow":"deploy.yml"}]}');
  const row = { closes: { critical: 'ask' } };
  assert.equal(refused('autonomy.levels.mine.closes', { autonomy: { levels: { mine: row } } }), 'critical; write "closes": "ask"');
  assert.equal(refused('owners["owner"].autonomy.actions.closes', { owners: { owner: { workMode: 'fix', autonomy: { actions: row } } } }), 'critical; write "closes": "ask"');
  assert.equal(refused('repos["owner/repo"].autonomy.actions.closes', { repos: { 'owner/repo': { workMode: 'fix', autonomy: { actions: row } } } }), 'critical; write "closes": "ask"');
  // In a project config an answer for a lower class held for the higher ones too.
  assert.equal(refused('autonomy.actions.closes', {}, { autonomy: { actions: { closes: { medium: 'ask' } } } }), 'critical; write "closes": "ask"');
  // An action without lists takes no object, and one read at several classes no answer key.
  assert.throws(() => resolved({ autonomy: { actions: { removals: { answer: 'ask' } } } }), /actions\.removals: must be one of allow, notify, ask/);
  assert.throws(() => resolved({ autonomy: { actions: { ready: { answer: 'ask' } } } }), /actions\.ready\.answer: unknown key/);
});
