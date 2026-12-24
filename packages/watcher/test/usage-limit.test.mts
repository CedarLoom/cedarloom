import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { agent } from '@cedarloom/hosts/agent/contract';
import { workerOf } from '@cedarloom/hosts/registry';
import { type Candidate, heldBy, resetOf, routed, snapshotOf, type Usage, unpaused } from '@cedarloom/config/account-usage';
import type { Account, AgentUsage, Window } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';
import { accountsReport } from '../src/accounts-report.mts';
import { codexHome } from '../../shared/test/codex-home.mts';
import { pluginList } from '../../shared/test/fake-claude.mts';
import { initRepo } from '../../shared/test/git-repo.mts';

// Each agent's output of a run that stopped at its usage limit, as the plain provider keeps it in output.jsonl. Reconstructed from each
// agent's source and docs (Codex: codex-rs/protocol/src/error.rs; Claude Code: its error texts; Antigravity: Gemini CLI's JSON error;
// OpenCode: packages/core/src/session/to-session-error.ts),
// not captured from a live run.
const fixture = (agent: Agent) => readFileSync(fileURLToPath(new URL(`../../shared/test/fixtures/limit/${agent}.jsonl`, import.meta.url)), 'utf8');
// Local times, as the agents print them.
const at = new Date(2026, 11, 3, 13, 0).getTime();
const two = new Date(2026, 11, 3, 14, 0).getTime();
const usageOff: Usage = { state: 'off', why: 'test' };

test('usage limit: each agent\'s limit output gives its reset, and no other end or model text counts as a limit', () => {
  assert.deepEqual(agent('claude').limitOf(fixture('claude'), at), { resetsAt: two });
  assert.deepEqual(agent('codex').limitOf(fixture('codex'), at), { resetsAt: two });
  assert.deepEqual(agent('antigravity').limitOf(fixture('antigravity'), at), { resetsAt: at + (2 * 3600 + 30 * 60 + 5) * 1000 });
  // A reset past now rolls to the next day; a weekday and a Codex date name their day.
  assert.deepEqual(agent('claude').limitOf(fixture('claude'), new Date(2026, 11, 3, 15, 0).getTime()), { resetsAt: new Date(2026, 11, 4, 14, 0).getTime() });
  assert.deepEqual(agent('claude').limitOf(JSON.stringify({ type: 'result', is_error: true, result: 'You\'ve hit your weekly limit · resets Mon 12:00am' }), at), { resetsAt: new Date(2026, 11, 7, 0, 0).getTime() });
  assert.deepEqual(agent('codex').limitOf(JSON.stringify({ type: 'error', message: 'You’ve hit your usage limit. Try again at Dec 11th, 2026 2:00 PM.' }), at), { resetsAt: new Date(2026, 11, 11, 14, 0).getTime() });
  assert.deepEqual(agent('codex').limitOf(JSON.stringify({ type: 'turn.failed', error: { message: 'You’ve hit your usage limit. Try again later.' } }), at), { resetsAt: null });
  // One object across lines, as a CLI may print it; a zone other than this machine's names no reset the watcher can trust.
  assert.deepEqual(agent('antigravity').limitOf(JSON.stringify(JSON.parse(fixture('antigravity')), null, 2), at), { resetsAt: at + (2 * 3600 + 30 * 60 + 5) * 1000 });
  // agy's quota error as a text, as its weekly quota ends.
  assert.deepEqual(agent('antigravity').limitOf(JSON.stringify({ status: 'ERROR', response: 'Let me read the files.', error: 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 37h29m20s. (response may be truncated)' }), at), { resetsAt: at + (37 * 3600 + 29 * 60 + 20) * 1000 });
  assert.deepEqual(agent('opencode').limitOf(fixture('opencode'), at), { resetsAt: at + 3_600_000 });
  assert.deepEqual(agent('opencode').limitOf(JSON.stringify({ type: 'error', error: { type: 'provider.rate-limit', message: 'Rate limited' } }), at), { resetsAt: null });
  assert.deepEqual(agent('claude').limitOf(JSON.stringify({ type: 'result', is_error: true, result: 'You\'ve hit your limit · resets 2pm (Nowhere/Else)' }), at), { resetsAt: null });
  for (const [name, output] of [
    ['claude', JSON.stringify({ type: 'result', is_error: false, result: 'You’ve hit your session limit · resets 2pm' })],
    ['claude', JSON.stringify({ type: 'result', is_error: true, result: 'You\'ve hit your monthly spend limit' })],
    ['claude', JSON.stringify({ type: 'result', is_error: true, result: 'API Error: 500' })],
    ['codex', JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'You’ve hit your usage limit. Try again at 2:00 PM.' } })],
    ['codex', JSON.stringify({ type: 'error', message: 'stream disconnected before completion' })],
    ['codex', `${fixture('codex')}${JSON.stringify({ type: 'turn.completed', usage: {} })}\n`],
    ['antigravity', JSON.stringify({ error: { type: 'RetryableQuotaError', message: 'RESOURCE_EXHAUSTED: exhausted your capacity for this minute', code: 429 } })],
    ['antigravity', `${fixture('antigravity')}${JSON.stringify({ response: 'done' })}\n`],
    ['antigravity', JSON.stringify({ response: 'You have exhausted your capacity on this model.' })],
    ['claude', fixture('codex')],
    ['antigravity', ''],
    ['opencode', JSON.stringify({ type: 'error', error: { type: 'provider.auth', message: 'Invalid API key' } })],
    ['opencode', JSON.stringify({ type: 'text', part: { text: 'provider.quota' } })],
  ] as const) assert.equal(agent(name).limitOf(output, at), null, `${name}: ${output}`);
  // Shared text patterns used by the Orca session provider against rendered terminal lines.
  assert.deepEqual(agent('claude').limitInText!('Done.\nYou\u2019ve hit your session\nlimit \u00b7 resets 2pm\n\u276f', at), { resetsAt: two });
  assert.deepEqual(agent('codex').limitInText!('Error:\nYou\u2019ve hit your usage limit. Visit https://chatgpt.com/settings/usage\nor try again at Dec 11th, 2026 2:00 PM.', at), { resetsAt: new Date(2026, 11, 11, 14, 0).getTime() });
  assert.deepEqual(agent('antigravity').limitInText!('RetryableQuotaError: exhausted your capacity for this minute\nIndividual quota reached.\nResets in 2h30m5s.', at), { resetsAt: at + (2 * 3600 + 30 * 60 + 5) * 1000 });
  assert.equal(agent('antigravity').limitInText!('RetryableQuotaError: RESOURCE_EXHAUSTED: exhausted your capacity for this minute', at), null);
  assert.equal(agent('antigravity').limitInText!('RetryableQuotaError: RESOURCE_EXHAUSTED: You have\nexhausted your capacity on this model. Your quota will reset after 45s.', at), null);
  assert.equal(agent('claude').limitInText!('You\'ve hit your monthly spend limit', at), null);
  // Mid-line code text does not match, and far-future resets are bounded to null.
  assert.equal(agent('claude').limitInText!('const msg = "You\'ve hit your session limit \u00b7 resets 2pm";', at), null);
  assert.deepEqual(agent('antigravity').limitInText!('Individual quota reached. Resets in 9999999999999h.', at), { resetsAt: null });
  assert.deepEqual(agent('codex').limitInText!('You\u2019ve hit your usage limit. Try again at Dec 31st, 9999 11:59 PM.', at), { resetsAt: null });
});

test('claude start: a model named without an effort, as by a flow step or bench configuration, gets effort high', () => {
  assert.equal(workerOf({ agent: 'claude', model: 'sonnet' }).effort, 'high');
});

test('usage limit: a Claude result naming the usage limit and a reset at 14:00 pauses claude until 14:00 and continues on an antigravity candidate', () => {
  const limit = agent('claude').limitOf(fixture('claude'), at);
  const paused = { claude: resetOf(limit!.resetsAt, usageOff, 'claude', at) };
  assert.equal(paused.claude, two);
  const candidates: Candidate[] = [{ agent: 'claude', model: 'opus' }, { agent: 'antigravity', model: 'gemini-3-pro-high' }];
  assert.deepEqual(unpaused(routed(candidates, { graded: false, critical: false, usage: usageOff, started: {}, now: at }), paused, at + 60_000), [{ agent: 'antigravity', model: 'gemini-3-pro-high' }]);
});

test('usage limit: without a reset in the output the pause lasts until the reading\'s used-up window resets, else 60 minutes', () => {
  const window = (pct: number, resetsAt: number): Window => ({ pct, resetsAt });
  const account: Account = { agent: 'codex', id: 'a', active: true, disabled: false, status: 'ok', age: 0, five: window(100, two), seven: window(40, at + 86_400_000), models: {} };
  const codex: AgentUsage = { agent: 'codex', reader: 'test', state: 'read', accounts: [account] };
  const usage: Usage = { state: 'on', agents: [codex] };
  assert.equal(resetOf(null, usage, 'codex', at), two);
  assert.equal(resetOf(null, usage, 'claude', at), at + 3_600_000);
  assert.equal(resetOf(null, { state: 'on', agents: [{ ...codex, accounts: [{ ...account, five: window(80, two) }] }] }, 'codex', at), at + 3_600_000);
});

const no = () => false;
test('usage limit: a limit held on two accounts leaves the signed-in one with room to start, and holds claude while the signed-in one is held', () => {
  const until = Date.parse('2026-12-21T06:59:59.732Z');
  const pooled = (id: string, active: boolean, p5: number, p7: number): Account => ({ agent: 'claude', id, active, disabled: false, status: 'ok', age: 0, five: { pct: p5, resetsAt: two }, seven: { pct: p7, resetsAt: until }, models: {} });
  const claude: AgentUsage = { agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [pooled('4', false, 0, 100), pooled('7', false, 0, 100), pooled('9', true, 7, 3)] };
  const usage: Usage = { state: 'on', agents: [claude] };
  const opus: Candidate[] = [{ agent: 'claude', model: 'opus' }];
  // A whole-agent key holds no start while the reading is read, and that reading settles it, so a later unread reading holds nothing.
  const room = heldBy(usage, { claude: until, 'claude@4': until, 'claude@7': until - 60_000 }, at, no);
  assert.deepEqual([room.paused, room.settled], [{}, ['claude']]);
  const kept = room.usage.state === 'on' ? room.usage.agents[0] : undefined;
  assert.ok(kept?.state === 'read');
  assert.deepEqual(kept.accounts.map((a) => [a.id, a.disabled]), [['4', true], ['7', true], ['9', false]]);
  assert.deepEqual(unpaused(opus, room.paused, at), opus);
  const signedIn = heldBy(usage, { 'claude@9': two }, at, no);
  assert.deepEqual([signedIn.paused, signedIn.held], [{ claude: two }, { claude: ['9'] }]);
  assert.deepEqual(unpaused(opus, signedIn.paused, at), []);
  // No reachable account left: claude waits for the earliest held reset.
  const usedUp: Usage = { state: 'on', agents: [{ ...claude, accounts: [pooled('4', false, 0, 100), pooled('7', false, 0, 100)] }] };
  const none = heldBy(usedUp, { 'claude@4': until, 'claude@7': until - 60_000 }, at, no);
  assert.deepEqual([none.paused, none.held], [{ claude: until - 60_000 }, { claude: ['4', '7'] }]);
  // A start that can pass --account passes over the held signed-in account; with none else reachable the agent waits.
  const picked = heldBy(usage, { 'claude@9': two }, at, () => true);
  assert.deepEqual([picked.paused, picked.held], [{}, {}]);
  const alone = heldBy({ state: 'on', agents: [{ ...claude, accounts: [pooled('9', true, 7, 3)] }] }, { 'claude@9': two }, at, () => true);
  assert.deepEqual([alone.paused, alone.held], [{ claude: two }, { claude: ['9'] }]);
  // A hold past its reset holds nothing; an unread reading keeps a held account's agent until the latest held reset.
  assert.deepEqual(heldBy(usage, { 'claude@9': at - 1 }, at, no).paused, {});
  assert.deepEqual(heldBy({ state: 'on', agents: [{ agent: 'claude', reader: 'pool/acc', state: 'unknown', why: 'test' }] }, { claude: two, 'claude@9': until, 'claude@4': two }, at, no).paused, { claude: until });
});

// The usage report script with a state folder holding samples, if given, and a user config.
const report = (samples: object | null, config: object) => {
  const root = mkdtempSync(join(tmpdir(), 'usage-report-'));
  const watcher = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  if (samples) writeFileSync(join(watcher, 'usage-samples.json'), JSON.stringify(samples));
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify(config));
  const script = fileURLToPath(new URL('../src/usage-report.mts', import.meta.url));
  return spawnSync(process.execPath, [script], { cwd: root, env: { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
};

test('usage report: each account of the kept readings prints by its number with its percents, resets and the lines in force', () => {
  const read = Date.parse('2026-12-14T09:00:00Z'), five = Date.parse('2026-12-14T12:00:00Z'), week = Date.parse('2026-12-18T00:00:00Z');
  const pooled = (id: string, active: boolean, p5: number, p7: number, lines: NonNullable<Account['lines']>): Account => ({ agent: 'claude', id, active, disabled: false, status: 'ok', age: 0, five: { pct: p5, resetsAt: five }, seven: { pct: p7, resetsAt: week }, models: {}, lines });
  const claude: AgentUsage = { agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [pooled('2', true, 91, 40, { fiveHour: 90, weekly: 95 }), pooled('5', false, 12.5, 96, { fiveHour: 80, weekly: 80 })] };
  // Codex accounts by their codex-auth keys, which print as their places; the codex lines come from the user config.
  const codex = { at: read, working: 1, accounts: { 'key-b': { p5: 30, r5: null, p7: 70, r7: week }, 'key-a': { p5: 0, r5: null, p7: 5, r7: null } } };
  const out = report({ claude: { reading: snapshotOf(claude, 2, read), samples: [] }, codex: { reading: codex, samples: [] } }, { usage: { lines: { codex: { fiveHour: 70 } } } });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { agents: [
    { agent: 'claude', readAt: '2026-12-14T09:00:00.000Z', accounts: [
      { account: 2, fiveHour: { pct: 91, resetsAt: '2026-12-14T12:00:00.000Z' }, sevenDay: { pct: 40, resetsAt: '2026-12-18T00:00:00.000Z' }, lines: { fiveHour: 90, weekly: 95, from: 'account' } },
      { account: 5, fiveHour: { pct: 12.5, resetsAt: '2026-12-14T12:00:00.000Z' }, sevenDay: { pct: 96, resetsAt: '2026-12-18T00:00:00.000Z' }, lines: { fiveHour: 80, weekly: 80, from: 'account' } },
    ] },
    { agent: 'codex', readAt: '2026-12-14T09:00:00.000Z', accounts: [
      { account: 1, fiveHour: { pct: 30, resetsAt: null }, sevenDay: { pct: 70, resetsAt: '2026-12-18T00:00:00.000Z' }, lines: { fiveHour: 70, weekly: 95, from: 'user' } },
      { account: 2, fiveHour: { pct: 0, resetsAt: null }, sevenDay: { pct: 5, resetsAt: null }, lines: { fiveHour: 70, weekly: 95, from: 'user' } },
    ] },
  ] });
});

test('accounts report: each agent prints its provider and reader and each account by its id and name with its state, windows, model windows and lines, or why it is unknown', () => {
  const now = Date.parse('2026-12-14T09:00:00Z'), five = Date.parse('2026-12-14T12:00:00Z');
  const base = { disabled: false, status: 'ok', age: 60, five: null, seven: null, models: {} };
  const readings: AgentUsage[] = [
    { agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [
      { ...base, agent: 'claude', id: '2', name: 'work', active: true, five: { pct: 91, resetsAt: five }, seven: { pct: 40, resetsAt: null }, lines: { fiveHour: 90, weekly: 95 } },
      { ...base, agent: 'claude', id: '3', active: false, disabled: true, status: 'relogin_required', age: Infinity },
    ] },
    // An age past what a Date holds reads as no time.
    { agent: 'codex', reader: 'codex-auth', state: 'read', accounts: [{ ...base, agent: 'codex', id: 'someone@example.com', active: true, age: 1e13 }] },
    { agent: 'antigravity', reader: 'agy usage', state: 'read', accounts: [{ ...base, agent: 'antigravity', id: 'signed-in', active: true, age: 0, models: { 'gemini-3-pro': { five: { pct: 20, resetsAt: five }, seven: null, group: 'Gemini Models' }, 'claude-opus': { five: null, seven: null } } }] },
    { agent: 'opencode', reader: 'opencode', state: 'unknown', why: 'opencode not on PATH' },
  ];
  const lines = (fiveHour: number, weekly: number, layer: 'user' | 'default') => ({ fiveHour, weekly, layer });
  const resolved: Parameters<typeof accountsReport>[1] = {
    accounts: { claude: { provider: 'pool/acc', layer: 'user' }, codex: { provider: 'signed-in', layer: 'default' }, antigravity: { provider: 'signed-in', layer: 'default' }, copilot: { provider: 'signed-in', layer: 'default' }, opencode: { provider: 'signed-in', layer: 'default' } },
    usage: { lines: { claude: lines(90, 95, 'default'), codex: lines(70, 95, 'user'), antigravity: lines(90, 95, 'default'), copilot: lines(90, 95, 'default'), opencode: lines(90, 95, 'default') } },
  };
  const account = (id: string, extra: object) => ({ id, kind: 'subscription', name: null, active: true, disabled: false, status: 'ok', readAt: '2026-12-14T08:59:00.000Z', fiveHour: null, sevenDay: null, models: {}, ...extra });
  assert.deepEqual(accountsReport(readings, resolved, now), { agents: [
    { agent: 'claude', provider: 'pool/acc', reader: 'pool/acc', vendor: 'anthropic', state: 'read', accounts: [
      account('2', { name: 'work', fiveHour: { pct: 91, resetsAt: '2026-12-14T12:00:00.000Z' }, sevenDay: { pct: 40, resetsAt: null }, lines: { fiveHour: 90, weekly: 95, from: 'account' } }),
      account('3', { active: false, disabled: true, status: 'relogin_required', readAt: null, lines: { fiveHour: 90, weekly: 95, from: 'default' } }),
    ] },
    { agent: 'codex', provider: 'signed-in', reader: 'codex-auth', vendor: 'openai', state: 'read', accounts: [account('#1', { readAt: null, lines: { fiveHour: 70, weekly: 95, from: 'user' } })] },
    { agent: 'antigravity', provider: 'signed-in', reader: 'agy usage', vendor: 'google', state: 'read', accounts: [account('signed-in', {
      readAt: '2026-12-14T09:00:00.000Z',
      models: { 'gemini-3-pro': { fiveHour: { pct: 20, resetsAt: '2026-12-14T12:00:00.000Z' }, sevenDay: null, group: 'Gemini Models' }, 'claude-opus': { fiveHour: null, sevenDay: null, group: null } },
      lines: { fiveHour: 90, weekly: 95, from: 'default' },
    })] },
    { agent: 'opencode', provider: 'signed-in', reader: 'opencode', vendor: null, state: 'unknown', why: 'opencode not on PATH', accounts: [] },
  ] });
});

test('usage report without samples prints no agents and exits 0', () => {
  const out = report(null, {});
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { agents: [] });
});

// Claude stops at its limit after an uncommitted edit; Codex, started on the job again with a brief that goes on past the first one's
// last line, finds the edit and ends done.
const FAKE = (limit: string) => `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.345 (Claude Code)'; exit 0; fi
${pluginList()}
brief=$(tail -n 1 .cedarloom/brief.md)
if [ "$brief" = build ]; then
  echo wip > wip.txt
  cat '${limit}'
  exit 1
fi
[ -f wip.txt ] || exit 1
printf '{"pr":null,"summary":"continued","followUps":[]}\\n' > .cedarloom/result.json
`;

test('plain provider: a run at its usage limit reports limit, and continue runs the brief again on another agent in the same worktree, uncommitted edits included', async () => {
  const root = mkdtempSync(join(tmpdir(), 'usage-limit-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const limit = join(root, 'limit.jsonl');
  writeFileSync(limit, fixture('claude'));
  for (const cli of ['claude', 'codex']) writeFileSync(join(bin, cli), FAKE(limit), { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME: codexHome() };
  const script = fileURLToPath(new URL('../../providers/src/session/plain.mts', import.meta.url));
  const provider = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  const ended = async (job: string) => {
    for (let i = 0; i < 100; i++) {
      const out = JSON.parse(provider('status', job).stdout);
      if (out.status !== 'running') return out;
      await sleep(100);
    }
    throw new Error('the fake worker did not end');
  };
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'build\n');

  const first = JSON.parse(provider('start', '--sandbox', 'none', '--repo', repo, '--branch', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto').stdout);
  const stopped = await ended(first.job);
  assert.equal(stopped.status, 'failed');
  assert.equal(stopped.limit.agent, 'claude');
  const reset = new Date(stopped.limit.resetsAt);
  assert.deepEqual([reset.getHours(), reset.getMinutes()], [14, 0]);

  const next = JSON.parse(provider('continue', first.job, '--sandbox', 'none', '--agent', 'codex', '--permission-mode', 'auto').stdout);
  assert.notEqual(next.job, first.job);
  assert.equal(next.branch, 'main');
  const done = await ended(next.job);
  assert.equal(done.status, 'done');
  assert.equal(done.result.summary, 'continued');
  assert.equal(readFileSync(join(next.worktree, 'wip.txt'), 'utf8'), 'wip\n');
  assert.equal(next.worktree, first.worktree);
  // The old job is gone: only the new one reaches the worktree.
  assert.equal(provider('status', first.job).status, 2);
});
