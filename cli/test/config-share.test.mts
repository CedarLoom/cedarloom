import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SESSION_MARKS } from '../../packages/hosts/src/agents.mts';
import { CLI, setup } from './fixtures.mts';

// The user config user, and config import of a file holding given, answered with answer from a pipe that counts as a terminal, outside any session.
function importing(user: object) {
  const { home, file, env, cli } = setup(JSON.stringify(user));
  const terminal = join(home, 'terminal.mjs'), part = join(home, 'part.json');
  writeFileSync(terminal, 'process.stdin.isTTY = true; process.stdout.isTTY = true;\n');
  const marks = Object.fromEntries(SESSION_MARKS.map((name) => [name, '']));
  const run = (given: object | string, answer = 'y', extra: NodeJS.ProcessEnv = {}, options = ['--import', terminal]) => {
    writeFileSync(part, typeof given === 'string' ? given : JSON.stringify(given));
    return spawnSync(process.execPath, [...options, CLI, 'config', 'import', part], { env: { ...env, ...marks, ...extra }, input: `${answer}\n`, encoding: 'utf8' });
  };
  return { file, cli, run, held: () => JSON.parse(readFileSync(file, 'utf8')) };
}
const nightly = { enabled: true, trigger: 'issue.opened', flow: 'builtin/triage' };
const rule = { description: 'a destroy', match: [{ command: 'terraform destroy' }], reason: 'Ask first.', examples: { refused: ['terraform destroy'], passes: ['terraform plan'] } };

test('cli: config export prints one part as a piece of cedarloom.json, without repository, account, path and secret, and names what it left out', () => {
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const { cli } = setup(JSON.stringify({
    trustedAuthors: ['jane-doe'],
    owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/site': { path: '/srv/site' } },
    flow: { triggers: { nightly: {
      '//': 'for acme/site', ...nightly, trigger: 'pr.opened', filter: { labels: ['bug', 'acme-only', 'area/ui'], authors: ['someone'], branches: ['release/1.x'] },
      timezone: 'Europe/Berlin', precheck: ['/home/jane/check.sh', token],
    } } },
    guard: { rules: { 'custom-infra': {
      description: 'a change of infra', reason: 'Ask @someone, or see https://wiki.example/infra.', action: 'ask',
      match: [{ path: 'infra/**' }, { path: '/home/jane/keys/*' }, { command: 'terraform destroy', option: `--token=${token}` }, { command: 'gh repo delete other/repo' }],
      examples: { refused: [{ path: 'infra/main.tf' }, 'terraform -chdir=/srv/site destroy'], passes: ['terraform plan', 'mail jane@example.com'] },
    } } },
    autonomy: { level: 'mine', levels: { mine: { merge: { upTo: 'low', answer: 'allow' }, ready: { upTo: 'low', answer: 'allow', block: [{ repo: 'other/secret' }] }, dependencies: { answer: 'ask', block: [{ package: '@types/*' }] } } } },
    models: { review: ['frontier', { command: 'review-tool --all' }], light: 'fast' },
    labels: { ready: 'go' },
  }));
  const shared = (part: string, value: object, left: string[]) => {
    const out = cli('config', 'export', part);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), value, part);
    assert.deepEqual(out.stderr.trim().replace(/^.*?: /, '').split(', ').filter(Boolean), left.map((key) => `${part}${key}`), part);
  };
  shared('flow.triggers.nightly', { flow: { triggers: { nightly: { ...nightly, trigger: 'pr.opened', filter: { labels: ['bug', 'area/ui'], branches: ['release/1.x'] }, timezone: 'Europe/Berlin' } } } },
    ['.filter.labels[1]', '.filter.authors', '.precheck']);
  shared('guard.rules.custom-infra', { guard: { rules: { 'custom-infra': { description: 'a change of infra', action: 'ask', match: [{ path: 'infra/**' }], examples: { refused: [{ path: 'infra/main.tf' }], passes: ['terraform plan'] } } } } },
    ['.reason', '.match[1].path', '.match[2].option', '.match[3].command', '.examples.refused[1]', '.examples.passes[1]']);
  // Without an entry of its block list an action would pass more, so it goes whole.
  shared('autonomy.levels.mine', { autonomy: { levels: { mine: { merge: { upTo: 'low', answer: 'allow' }, dependencies: { answer: 'ask', block: [{ package: '@types/*' }] } } } } }, ['.ready.block[0].repo']);
  shared('models.review', { models: { review: ['frontier'] } }, ['[1].command']);
  shared('labels.ready', { labels: { ready: 'go' } }, []);
  assert.match(cli('config', 'export', 'labels.shape').stderr, /labels\.shape: not set in /);
  for (const part of ['autonomy.level', 'trustedAuthors', 'owners.acme', 'models', 'labels.']) assert.equal(cli('config', 'export', part).status, 2, part);
});

test('cli: config import shows the difference and writes only after a yes in the user\'s own terminal', () => {
  const { file, run, held } = importing({ maxWorkers: 2, models: { light: 'standard' } });
  const before = readFileSync(file, 'utf8'), given = { models: { light: 'fast' } };
  for (const [out, why] of [
    [run(given, 'n'), /nothing written/],
    [run(given, 'y', {}, []), /no terminal to ask/],
    [run(given, 'y', { CLAUDE_CODE_CHILD_SESSION: '1' }), /only the user imports/],
  ] as const) {
    assert.equal(out.status, 1);
    assert.match(out.stderr, why);
    assert.equal(readFileSync(file, 'utf8'), before);
  }
  const out = run(given);
  assert.equal(out.status, 0, out.stderr);
  assert.ok(out.stdout.includes('models.light\n- "standard"\n+ "fast"\n'), out.stdout);
  assert.deepEqual(held(), { maxWorkers: 2, models: { light: 'fast' } });
  assert.equal(readFileSync(`${file}.bak`, 'utf8'), before);
  // What the loader refuses stays out after a yes too.
  assert.match(run({ models: { light: 'huge' } }).stderr, /not written: the loader refuses the result/);
  assert.deepEqual(held(), { maxWorkers: 2, models: { light: 'fast' } });
});

test('cli: config import switches a trigger off, only makes the guard stricter and gives an own level a new name', () => {
  const mine = { merge: { upTo: 'low' } };
  const { run, held } = importing({
    autonomy: { level: 'mine', levels: { mine } },
    flow: { triggers: { nightly } },
    // A section's switch would turn on a trigger of its name.
    owners: { acme: { flow: { triggers: { weekly: nightly } } } },
    guard: { rules: { 'comment-unmarked': { action: 'ask' }, 'custom-destroy': rule } },
  });
  const other = { ...rule, action: 'ask' };
  const out = run({
    autonomy: { levels: { mine: { merge: { upTo: 'critical', answer: 'allow' } } } },
    flow: { triggers: { nightly: { ...nightly, trigger: 'issue.closed' }, weekly: nightly, fresh: nightly } },
    guard: { rules: { 'comment-unmarked': { action: 'refuse' }, 'custom-destroy': other } },
  });
  assert.equal(out.status, 0, out.stderr);
  const { autonomy, flow, guard } = held();
  assert.deepEqual(autonomy, { level: 'mine', levels: { mine, 'mine-2': { merge: { upTo: 'critical', answer: 'allow' } } } });
  assert.deepEqual(flow.triggers, { nightly, 'nightly-2': { ...nightly, trigger: 'issue.closed', enabled: false }, 'weekly-2': { ...nightly, enabled: false }, fresh: { ...nightly, enabled: false } });
  assert.deepEqual(guard.rules, { 'comment-unmarked': { action: 'refuse' }, 'custom-destroy': rule, 'custom-destroy-2': other });
});

test('cli: config import refuses and names what loosens CedarLoom or runs a command here, and then writes nothing of the file', () => {
  const { file, run } = importing({ guard: { rules: { 'comment-unmarked': { action: 'ask' } } } });
  const before = readFileSync(file, 'utf8');
  const refused = (given: object | string, ...keys: string[]) => {
    const out = run(given);
    assert.equal(out.status, 1);
    assert.deepEqual(out.stderr.trim().split('\n').slice(1).map((line) => line.split(': ')[0]), keys, out.stderr);
    assert.equal(readFileSync(file, 'utf8'), before);
  };
  refused({ labels: { ready: 'go' }, autonomy: { level: 'full', actions: { merge: { upTo: 'critical', answer: 'allow' } } }, mergeHours: {}, branchRules: {}, trustedAuthors: ['x'] },
    'autonomy.level', 'autonomy.actions', 'mergeHours', 'branchRules', 'trustedAuthors');
  refused({ flow: { triggers: { a1: { ...nightly, precheck: ['sh'] } }, reviewCommand: 'x', points: {} }, terminalCommand: 'x', models: { review: { low: ['fast', { command: 'x' }] } } },
    'flow.triggers.a1.precheck', 'flow.reviewCommand', 'flow.points', 'terminalCommand', 'models.review.low[1].command');
  refused({ features: { guard: false }, guard: { rules: { 'github-merge': { enabled: false }, 'github-admin': { action: 'allow' }, 'comment-unmarked': { enabled: true, action: 'allow' }, 'custom-x': { ...rule, enabled: false } }, tools: {} } },
    'features', 'guard.rules.github-merge.enabled', 'guard.rules.github-admin', 'guard.rules.comment-unmarked', 'guard.rules.custom-x.enabled', 'guard.tools');
  // A null would remove the rule that holds here; a shipped trigger would go off.
  refused('{"guard": {"rules": {"comment-unmarked": null}}, "labels": {"__proto__": "x"}, "flow": {"triggers": {"implement": {"enabled": true}}}}', 'guard.rules.comment-unmarked', 'labels.__proto__', 'flow.triggers.implement');
  assert.equal(existsSync(`${file}.bak`), false);
});
