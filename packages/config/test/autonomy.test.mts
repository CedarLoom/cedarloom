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
  assert.equal(merge({ autonomy: { actions: { merge: { upTo: 'critical' } } } }), 'nnnn');
  assert.equal(merge({ autonomy: { level: 'full', actions: { merge: 'ask' } } }), 'aaaa');
  // A project cannot start or widen it, by its row or by its level.
  assert.equal(merge({}, { autonomy: { actions: { merge: { upTo: 'critical' } } } }), 'aaaa');
  assert.equal(merge({ autonomy: { level: 'low' } }, { autonomy: { level: 'high', actions: { merge: { upTo: 'critical' } } } }), 'naaa');
  assert.equal(merge({ autonomy: { level: 'full' } }, { autonomy: { actions: { merge: 'ask' } } }), 'aaaa');
  assert.equal(merge({ autonomy: { level: 'full' } }, { autonomy: { level: 'medium' } }), 'nnaa');
});

void test('autonomy: approvePlans is the nearest layer\'s, and a project config only starts it earlier', () => {
  const at = (user: object, project?: object) => { const { autonomy, sources } = resolved(user, project); return [autonomy.approvePlans, sources['autonomy.approvePlans']]; };
  const from = (approvePlans: string) => ({ autonomy: { approvePlans } });
  const owner = { owners: { owner: from('medium') } }, repo = { repos: { 'owner/repo': from('never') } };
  assert.deepEqual(at({}), ['never', 'default']);
  assert.deepEqual(at({ autonomy: { level: 'full', approvePlans: 'high' } }), ['high', 'user']);
  assert.deepEqual(at({ ...from('critical'), ...owner }), ['medium', 'owner']);
  assert.deepEqual(at({ ...from('critical'), ...owner, ...repo }), ['never', 'local']);
  assert.deepEqual(at(repo, from('critical')), ['critical', 'project']);
  assert.deepEqual(at(from('high'), from('low')), ['low', 'project']);
  for (const looser of ['critical', 'never', 'high']) assert.deepEqual(at(from('high'), from(looser)), ['high', 'user'], looser);
  for (const layers of [[from('none')], [{ owners: { owner: from('none') } }], [{ repos: { 'owner/repo': from('none') } }], [{}, from('none')]] as [object, object?][]) assert.throws(() => resolved(...layers), /autonomy\.approvePlans: must be one of low, medium, high, critical, never/);
});

void test('autonomy: an action judged at one risk takes one answer in every scope, alone or beside its lists', () => {
  const block = [{ workflow: 'deploy.yml' }];
  const at = (user: object, project?: object) => { const { answers, scopes } = resolved(user, project); return [answers.removals.critical, answers.dispatch.critical, scopes.dispatch.block]; };
  const actions = { removals: 'notify', dispatch: { answer: 'allow', block } };
  assert.deepEqual(at({ autonomy: { actions } }), ['notify', 'allow', block]);
  assert.deepEqual(at({ autonomy: { level: 'mine', levels: { mine: actions } } }), ['notify', 'allow', block]);
  assert.deepEqual(at({ owners: { owner: { workMode: 'maintain', autonomy: { actions } } } }), ['notify', 'allow', block]);
  assert.deepEqual(at({ repos: { 'owner/repo': { workMode: 'maintain', autonomy: { actions } } } }), ['notify', 'allow', block]);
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
  assert.equal(refused('owners["owner"].autonomy.actions.closes', { owners: { owner: { workMode: 'maintain', autonomy: { actions: row } } } }), 'critical; write "closes": "ask"');
  assert.equal(refused('repos["owner/repo"].autonomy.actions.closes', { repos: { 'owner/repo': { workMode: 'maintain', autonomy: { actions: row } } } }), 'critical; write "closes": "ask"');
  // In a project config an answer for a lower class held for the higher ones too.
  assert.equal(refused('autonomy.actions.closes', {}, { autonomy: { actions: { closes: { medium: 'ask' } } } }), 'critical; write "closes": "ask"');
  // An action without lists takes no object, and one read at several classes no answer without its class.
  assert.throws(() => resolved({ autonomy: { actions: { removals: { answer: 'ask' } } } }), /actions\.removals: must be one of allow, notify, ask/);
  assert.throws(() => resolved({ autonomy: { actions: { merge: { answer: 'notify' } } } }), /actions\.merge\.upTo: must be one of low, medium, high, critical/);
});

// A row's or the gates' four answers, low to critical, as one text.
const four = (row: Record<string, unknown>) => ['low', 'medium', 'high', 'critical'].map((risk) => String(row[risk])).join(' ');

void test('autonomy: a row up to a risk answers there and below and asks above, in every scope', () => {
  const merge = { upTo: 'high' }, questions = { upTo: 'low', answer: 'allow' }, block = [{ label: 'security' }];
  const actions = { merge, questions, cappedStop: { upTo: 'medium' }, ready: { upTo: 'medium', answer: 'allow', block } };
  for (const user of [
    { autonomy: { actions } }, { autonomy: { level: 'full', actions } }, { autonomy: { level: 'mine', levels: { mine: actions } } },
    { owners: { owner: { autonomy: { actions } } } }, { repos: { 'owner/repo': { autonomy: { actions } } } },
  ]) {
    const { answers, scopes } = resolved(user);
    assert.deepEqual([four(answers.merge), four(answers.questions), answers.cappedStop.medium, answers.cappedStop.critical, four(answers.ready), scopes.ready.block],
      ['notify notify notify ask', 'allow ask ask ask', 'notify', 'ask', 'allow allow ask ask', block], JSON.stringify(user));
  }
  // A row the app writes beside a comment: ask, or no answer of its own.
  for (const action of ['merge', 'questions', 'cappedStop'] as const) {
    const commented = (row: object, project?: object) => resolved({ autonomy: { level: 'medium', actions: { [action]: { '//': 'mine', ...row } } } }, project).answers[action].medium;
    assert.deepEqual([commented({ answer: 'ask' }), commented({})], ['ask', 'notify'], action);
    assert.equal(commented({}, { autonomy: { actions: { [action]: { '//': 'mine', answer: 'ask' } } } }), 'ask', action);
    assert.equal(commented({}, { autonomy: { actions: { [action]: { '//': 'mine' } } } }), 'notify', action);
  }
  // The nearest row stands alone, and the lists of ready leave its answer to the layer below.
  const nearest = resolved({ autonomy: { actions: { merge: 'ask', ready: { upTo: 'high' } } }, repos: { 'owner/repo': { autonomy: { actions: { merge: { upTo: 'low' }, ready: { block } } } } } }).answers;
  assert.deepEqual([four(nearest.merge), four(nearest.ready)], ['notify ask ask ask', 'notify notify notify ask']);
  // A project config only tightens: the lower class and the stricter answer hold.
  const tightened = (user: object | string, own: object | string) => four(resolved({ autonomy: { actions: { merge: user } } }, { autonomy: { actions: { merge: own } } }).answers.merge);
  assert.equal(tightened({ upTo: 'critical', answer: 'allow' }, { upTo: 'medium' }), 'notify notify ask ask');
  assert.equal(tightened({ upTo: 'medium' }, { upTo: 'critical', answer: 'allow' }), 'notify notify ask ask');
  assert.equal(tightened({ upTo: 'critical' }, 'ask'), 'ask ask ask ask');
  for (const [actions, error] of [
    [{ merge: { upTo: 'all' } }, /merge\.upTo: must be one of low, medium, high, critical/], [{ merge: { upTo: 'high', answer: 'ask' } }, /merge\.answer: must be one of allow, notify/],
    [{ cappedStop: { upTo: 'high' } }, /cappedStop\.upTo: must be one of medium, critical/], [{ ready: { answer: 'notify' } }, /ready\.upTo: must be one of/],
    [{ merge: { upTo: 'high', low: 'ask' } }, /merge\.low: unknown key/],
  ] as [object, RegExp][]) {
    assert.throws(() => resolved({ autonomy: { actions } }), error);
    assert.throws(() => resolved({}, { autonomy: { actions } }), error);
  }
});

void test('autonomy: an answer per risk of an action judged at several is refused with the row that means the same, or the risk no row fits', () => {
  const refused = (user: object, project?: object) => {
    let said = '';
    assert.throws(() => resolved(user, project), (e: Error) => { said = e.message; return true; });
    return said.split('\n').map((line) => /json: (\S+): .*? per class; (.*)$/.exec(line)?.slice(1));
  };
  const top = (level: string, actions: object) => refused({ autonomy: { level, actions } });
  assert.deepEqual(top('none', { merge: 'notify' }), [['autonomy.actions.merge', 'write "merge": {"upTo":"critical"}']]);
  assert.deepEqual(top('none', { questions: { low: 'allow', medium: 'allow' } }), [['autonomy.actions.questions', 'write "questions": {"upTo":"medium","answer":"allow"}']]);
  // A class the row left out had the answer below it.
  assert.deepEqual(top('medium', { merge: { high: 'notify' } }), [['autonomy.actions.merge', 'write "merge": {"upTo":"high"}']]);
  assert.deepEqual(top('full', { ready: { critical: 'ask', block: [{ label: 'x' }] } }), [['autonomy.actions.ready', 'write "ready": {"upTo":"high","block":[{"label":"x"}]}']]);
  assert.deepEqual(top('full', { ready: { low: 'ask', medium: 'ask', high: 'ask', critical: 'ask', block: [{ label: 'x' }] } }), [['autonomy.actions.ready', 'write "ready": {"answer":"ask","block":[{"label":"x"}]}']]);
  // A capped stop is judged at medium and critical alone.
  assert.deepEqual(top('none', { cappedStop: { low: 'allow', medium: 'notify', high: 'notify' } }), [['autonomy.actions.cappedStop', 'write "cappedStop": {"upTo":"medium"}']]);
  assert.match(top('medium', { merge: { low: 'allow' } })[0]![1]!, /^medium has no match: it answers notify where low answers allow/);
  assert.match(top('none', { merge: { critical: 'notify' } })[0]![1]!, /^critical has no match: it answers notify where high answers ask/);
  // Every place at once, each over the rows below it.
  const levels = { mine: { merge: { low: 'notify' } } }, entry = { autonomy: { actions: { merge: { high: 'ask' } } } };
  assert.deepEqual(refused({ autonomy: { level: 'full', levels, actions: { merge: { critical: 'ask' } } }, repos: { 'owner/repo': entry } }), [
    ['autonomy.levels.mine.merge', 'write "merge": {"upTo":"low"}'], ['autonomy.actions.merge', 'write "merge": {"upTo":"high"}'],
    ['repos["owner/repo"].autonomy.actions.merge', 'write "merge": {"upTo":"medium"}'],
  ]);
  // A row that left a class to levels that differ meant two things.
  assert.match(refused({ autonomy: { level: 'medium', actions: { merge: { high: 'ask' } } }, repos: { 'owner/repo': { autonomy: { level: 'low' } } } })[0]![1]!, /^medium has no match: it is left to the level/);
  // A repository's own answer stands in place of the row, whatever its level left there.
  const own = { level: 'full', actions: { merge: 'ask' } };
  assert.deepEqual(refused({ autonomy: { level: 'none', actions: { merge: { low: 'notify' } } }, repos: { 'o/a': { autonomy: own } } }), [['autonomy.actions.merge', 'write "merge": {"upTo":"low"}']]);
  // In a project config a class held for the higher ones too, and one it left out changed nothing.
  assert.deepEqual(refused({}, { autonomy: { actions: { merge: { medium: 'ask' } } } }), [['autonomy.actions.merge', 'write "merge": {"upTo":"low","answer":"allow"}']]);
});

void test('flow gates: each starts at its risk, in every layer, and the defaults ask what they asked', () => {
  const gates = (user: object, project?: object) => { const { low, medium, high, critical } = resolved(user, project && { flow: { gates: project } }).flow.gates; return [low, medium, high, critical].map((g) => [g.review, g.fixRounds, g.recheck, g.spec, g.securityReview].join(' ')); };
  const usual = '1 1 blocking false false', critical = '1 2 always true true';
  assert.deepEqual(gates({}), [usual, usual, usual, critical]);
  const own = { review: 'medium', recheck: { from: 'high', below: 'never' }, spec: 'never', securityReview: 'high', fixRounds: 3, criticalFixRounds: 4 };
  const set = ['0 3 never false false', '1 3 never false false', '1 3 always false true', '1 4 always false true'];
  assert.deepEqual(gates({ flow: { gates: own } }), set);
  assert.deepEqual(gates({ flow: { gates: { review: 'never', recheck: { from: 'low' } } }, owners: { owner: { flow: { gates: own } } } }), set);
  assert.deepEqual(gates({ repos: { 'owner/repo': { flow: { gates: own } } } }), set);
  assert.deepEqual(gates({ flow: { gates: { recheck: { from: 'never' } } } })[3], '1 2 blocking true true');
  assert.deepEqual(gates({}, { recheck: { from: 'medium' }, spec: 'high', criticalFixRounds: 3 }), [usual, '1 1 always false false', '1 1 always true false', '1 3 always true true']);
});

void test('flow gates: an object per risk is refused with the gates that mean the same, or the risk no gate fits', () => {
  const refused = (user: object, project?: object) => {
    let said = '';
    assert.throws(() => resolved(user, project), (e: Error) => { said = e.message; return true; });
    return said.split('\n').map((line) => /json: (\S+): takes one value per gate, not an object per risk class; (.*)$/.exec(line)?.slice(1));
  };
  const top = (gates: object) => refused({ flow: { gates } })[0]![1];
  assert.equal(top({ low: { review: 0 }, high: { spec: true, recheck: 'always' } }), 'write "gates": {"review":"medium","spec":"high","recheck":{"from":"high","below":"blocking"}}');
  assert.equal(top({ critical: { recheck: 'blocking', securityReview: false, fixRounds: 3 } }), 'write "gates": {"securityReview":"never","recheck":{"from":"never","below":"blocking"},"criticalFixRounds":3}');
  assert.equal(top({ low: { fixRounds: 2 }, medium: { fixRounds: 2 }, high: { fixRounds: 2 } }), 'write "gates": {"fixRounds":2}');
  assert.equal(top({ medium: { fixRounds: 3, spec: true } }), 'no match for spec of high, which is off where medium has it on; no match for fixRounds of medium, which is 3 where low is 1');
  assert.equal(top({ low: { recheck: 'never' }, critical: { spec: false } }), 'write "gates": {"spec":"never"}; no match for recheck of medium, which is blocking where low is never');
  // A section is read over the ones before it.
  assert.deepEqual(refused({ flow: { gates: { high: { spec: true } } }, repos: { 'owner/repo': { flow: { gates: { medium: { spec: true } } } } } }),
    [['flow.gates', 'write "gates": {"spec":"high"}'], ['repos["owner/repo"].flow.gates', 'write "gates": {"spec":"medium"}']]);
  // A project config is refused too, never read as one without gates.
  assert.deepEqual(refused({}, { flow: { gates: { high: { securityReview: true } } } }), [['flow.gates', 'write "gates": {"securityReview":"high"}']]);
  // It is read over the user config's sections, so the gates it names are no looser than theirs.
  assert.deepEqual(refused({ flow: { gates: { spec: 'medium' } }, repos: { 'owner/repo': { flow: { gates: { spec: 'low' } } } } }, { flow: { gates: { high: { spec: true } } } }), [['flow.gates', 'write "gates": {"spec":"low"}']]);
  assert.match(refused({}, { flow: { gates: { low: { fixRounds: 1 } } } })[0]![1]!, /^no match for fixRounds of low, medium and high, which only the user or local config sets$/);
});
