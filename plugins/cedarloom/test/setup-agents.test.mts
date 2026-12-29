import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { accountsRoom, propose } from '../skills/setup/scripts/agents.mts';

const claude = (model: string, effort: string) => ({ agent: 'claude', model, effort });
const command = { command: 'agy -p "$(cat)" --model gemini-4-neon-high' };
const table = {
  claude: { frontier: { model: 'opus', effort: 'high' }, standard: { model: 'sonnet', effort: 'medium' }, fast: { model: 'haiku', effort: 'medium' } },
  codex: { frontier: { model: 'gpt-a', effort: 'high' }, standard: { model: 'gpt-b', effort: 'medium' }, fast: { model: 'gpt-c', effort: 'medium' } },
};
const current: Parameters<typeof propose>[0] = { build: 'frontier', review: ['frontier', command, [claude('sonnet', 'medium')]], light: [claude('opus', 'medium')] };

test('setup agents: balanced names each role by the weakest grade that keeps its Claude model, keeps a list no grade reaches or on another agent, and merges equal reviewers', () => {
  assert.deepEqual(propose(current, 'balanced', ['claude', 'codex'], table), { build: 'frontier', review: ['frontier', command, 'standard'], light: 'frontier' });
  const fable = [claude('fable', 'max')];
  assert.deepEqual(propose({ ...current, build: fable, review: ['frontier', [claude('opus', 'high')]] }, 'balanced', ['claude'], table), { build: fable, review: ['frontier'], light: 'frontier' });
  // A monitor role the user config sets is proposed like the others.
  assert.deepEqual(propose({ ...current, judge: [claude('sonnet', 'medium')] }, 'balanced', ['claude'], table).judge, 'standard');
  // A list with a candidate on an agent outside agents keeps it.
  const codexToo = [claude('opus', 'high'), { agent: 'codex', model: 'gpt-x', effort: 'high' }];
  assert.deepEqual(propose({ ...current, build: codexToo }, 'balanced', ['claude'], table).build, codexToo);
});

test('setup agents: strict keeps each list and adds its grade\'s row on each proposed agent it lacks', () => {
  assert.deepEqual(propose(current, 'strict', ['claude', 'codex'], table), {
    build: [claude('opus', 'high'), { agent: 'codex', model: 'gpt-a', effort: 'high' }],
    review: [[claude('opus', 'high'), { agent: 'codex', model: 'gpt-a', effort: 'high' }], command, [claude('sonnet', 'medium'), { agent: 'codex', model: 'gpt-b', effort: 'medium' }]],
    light: [claude('opus', 'medium'), { agent: 'codex', model: 'gpt-a', effort: 'high' }],
  });
  const kept = [claude('opus', 'high'), { agent: 'codex', model: 'gpt-x', effort: 'xhigh' }];
  assert.deepEqual(propose({ ...current, build: kept }, 'strict', ['claude', 'codex'], table).build, kept);
});

test('setup agents: the shipped build models, which differ by risk class, are proposed per class, so no class below critical moves to the frontier model', () => {
  const home = mkdtempSync(join(tmpdir(), 'setup-agents-'));
  const out = spawnSync(process.execPath, [fileURLToPath(new URL('../skills/setup/scripts/agents.mts', import.meta.url)), 'claude'], { env: { ...process.env, PATH: home, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const { models } = JSON.parse(out.stdout.split('\nstrict:\n')[1] ?? '') as { models: { build: Record<string, { model: string }[]> } };
  assert.deepEqual(Object.entries(models.build).map(([risk, list]) => [risk, list[0]?.model]), [['low', 'sonnet'], ['medium', 'sonnet'], ['high', 'sonnet'], ['critical', 'opus']]);
});

test('setup agents: room counts the accounts under both of their lines and per model group, leaving out disabled accounts and stale readings', () => {
  const window = (pct: number) => ({ pct, resetsAt: null });
  const account = (number: number, five: number, seven: number, fable: number, extra = {}) => ({ agent: 'claude' as const, id: String(number), active: number === 1, disabled: false, status: 'ok', age: 10, five: window(five), seven: window(seven), models: { fable: { five: null, seven: window(fable) } }, ...extra });
  const accounts = [account(1, 10, 20, 0), account(2, 90, 20, 96), account(3, 0, 95, 3), account(5, 0, 0, 0, { disabled: true }), account(6, 0, 0, 0, { age: 3600 }), { agent: 'claude' as const, id: '4', active: false, disabled: false, status: 'no_credentials', age: 0, five: null, seven: null, models: {} }];
  assert.deepEqual(accountsRoom({ agent: 'claude', reader: 'pool/acc', state: 'read', accounts }, { fiveHour: 90, weekly: 95 }), { accounts: '6 accounts', room: ['1 of 6 under the lines', 'fable 2 of 6 under the line'] });
});

test('setup agents: an OpenCode row with its version, and roles proposed on it where no other agent is', () => {
  const bin = mkdtempSync(join(tmpdir(), 'setup-agents-'));
  writeFileSync(join(bin, 'opencode'), '#!/bin/sh\necho 2.1.4\n', { mode: 0o755 });
  const out = spawnSync(process.execPath, [fileURLToPath(new URL('../skills/setup/scripts/agents.mts', import.meta.url)), 'opencode'], { env: { ...process.env, PATH: bin }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^ opencode +2\.1\.4 +signed-in, 1 account +unknown$/m);
  assert.match(out.stdout, /\nbalanced:\n\{\n {2}"agents": \[\n {4}"opencode"\n {2}\]\n\}/);
});

test('setup agents: Copilot CLI is not proposed until agents names it, and the output says so', () => {
  const home = mkdtempSync(join(tmpdir(), 'setup-agents-')), bin = mkdtempSync(join(tmpdir(), 'setup-agents-'));
  writeFileSync(join(bin, 'copilot'), '#!/bin/sh\necho 1.0.119\n', { mode: 0o755 });
  mkdirSync(join(home, 'cedarloom'));
  const run = (user: object) => {
    writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
    const out = spawnSync(process.execPath, [fileURLToPath(new URL('../skills/setup/scripts/agents.mts', import.meta.url)), 'claude', 'copilot'], { env: { ...process.env, PATH: bin, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  };
  assert.match(run({}), /^Not proposed: .*copilot \(no model list read; name it in agents/m);
  assert.doesNotMatch(run({ agents: ['claude', 'copilot'] }), /copilot \(no model list read/);
});

test('setup agents: with Codex alone nothing proposed names Claude, with a readable model list, a short one and none', () => {
  for (const models of [['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'], ['gpt-6.2-sol'], null]) {
    const home = mkdtempSync(join(tmpdir(), 'setup-agents-')), bin = mkdtempSync(join(tmpdir(), 'setup-agents-'));
    // Codex's app server, which answers the model list alone; without one it ends at once.
    writeFileSync(join(bin, 'codex'), `#!${process.execPath}
if (process.argv[2] !== 'app-server' || ${models === null}) { console.log('0.180.0'); process.exit(); }
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') console.log(JSON.stringify({ id, result: {} }));
  else if (method === 'model/list') console.log(JSON.stringify({ id, result: { data: ${JSON.stringify(models)}.map((model) => ({ model })) } }));
  else if (id) process.exit();
});
`, { mode: 0o755 });
    const out = spawnSync(process.execPath, [fileURLToPath(new URL('../skills/setup/scripts/agents.mts', import.meta.url)), 'codex'], { env: { ...process.env, PATH: bin, HOME: home, XDG_CONFIG_HOME: home, CODEX_HOME: home }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.doesNotMatch(out.stdout, /claude/i);
    assert.match(out.stdout, /\nbalanced:\n\{\n {2}"agents": \[\n {4}"codex"\n {2}\]/);
    assert.equal(/^Proposed unchecked: codex /m.test(out.stdout), models?.length !== 3, out.stdout);
  }
});
