import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { type Account, check, pick, profileFolders, read, wrap } from '../lib/accounts.mts';
import type { Run } from '../lib/extension.mts';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-16T10:00:00Z');
const FIVE = { pct: 42, resetsAt: '2026-12-16T12:00:00Z' };
const SEVEN = { pct: 61.5, resetsAt: '2026-12-20T08:00:00Z' };

const config = (settings: Record<string, unknown>): string => JSON.stringify({ schemaVersion: 1, settings: Object.entries(settings).map(([key, value]) => ({ key, value })) });
const list = (...accounts: object[]): string => JSON.stringify({ schemaVersion: 1, accounts });
const LINES = config({ 'autoswitch.threshold': 90, 'autoswitch.weeklyThreshold': 95 });
const LISTED = list(
  { number: 1, email: 'work@example.com', alias: 'Work', active: true, usageStatus: 'ok', usageAgeSeconds: 30, threshold: 80, usage: { fiveHour: FIVE, sevenDay: SEVEN, scoped: [{ name: 'Fable', pct: 7, resetsAt: null }, { name: 'Opus 4.5', pct: 3, resetsAt: null }] } },
  { number: 2, email: 'lab@example.com', alias: 'lab@example.com', active: false, disabled: true, usageStatus: 'relogin_required', usage: null },
  { number: 3, email: 'api-key-3@token.local', active: false, usageStatus: 'api_key', threshold: null },
);

// A cswap that prints these for its two reads; an Error fails the call with its message.
const fake = (settings: string | Error, accounts: string | Error): Run => {
  const answers: Record<string, string | Error> = { 'config list --json': settings, 'list --json': accounts };
  return async (args) => {
    const line = args.join(' ');
    const answer = answers[line] ?? new Error(`unexpected cswap ${line}`);
    if (answer instanceof Error) throw answer;
    return answer;
  };
};

const held = (why: string): object => ({ agent: 'claude', state: 'unknown', why: `its lines unreadable: ${why}`, hold: true });
const folders = (): string[] => ['/p/sessions'];

await test('read: each account with its windows, its own or the global lines, and no address', async () => {
  const reading = await read(fake(LINES, LISTED), { agent: 'claude' });
  const empty = { age: 9_007_199_254_740_991, five: null, seven: null, models: {}, lines: { fiveHour: 90, weekly: 95 } };
  assert.deepEqual(reading, {
    agent: 'claude',
    state: 'read',
    accounts: [
      {
        agent: 'claude',
        id: '1',
        name: 'Work',
        active: true,
        disabled: false,
        status: 'ok',
        age: 30,
        five: { pct: 42, resetsAt: Date.UTC(2026, 11, 16, 12) },
        seven: { pct: 61.5, resetsAt: Date.UTC(2026, 11, 20, 8) },
        models: { fable: { five: null, seven: { pct: 7, resetsAt: null } } },
        lines: { fiveHour: 80, weekly: 95 },
      },
      { agent: 'claude', id: '2', active: false, disabled: true, status: 'relogin_required', ...empty },
      { agent: 'claude', id: '3', active: false, disabled: false, kind: 'api-key', status: 'api_key', ...empty },
    ],
  });
  const noWeekly = await read(fake(config({ 'autoswitch.threshold': 90, 'autoswitch.weeklyThreshold': null }), LISTED), { agent: 'claude' });
  assert.deepEqual(noWeekly.state === 'read' && noWeekly.accounts.map((a) => a.lines), [
    { fiveHour: 80, weekly: 80 },
    { fiveHour: 90, weekly: 90 },
    { fiveHour: 90, weekly: 90 },
  ]);
});

await test('read: unreadable lines or no cswap hold the starts, an unreadable list does not, and no reason names an address', async () => {
  const absent = new Error('cswap is not on PATH');
  assert.deepEqual(await read(fake(absent, absent), { agent: 'claude' }), held('cswap is not on PATH'));
  assert.deepEqual(await read(fake(config({}), LISTED), { agent: 'claude' }), held('cswap config printed no autoswitch.threshold or weeklyThreshold from 1 to 100'));
  const badLine = list({ number: 4, active: false, usageStatus: 'api_key', threshold: 0 });
  assert.deepEqual(await read(fake(LINES, badLine), { agent: 'claude' }), held('cswap list printed account 4 with a threshold outside 1 to 100'));
  const noStore = new Error('Error: no store for work@example.com');
  assert.deepEqual(await read(fake(LINES, noStore), { agent: 'claude' }), { agent: 'claude', state: 'unknown', why: 'Error: no store for <address>' });
  assert.deepEqual(await read(fake(LINES, LISTED), { agent: 'codex' }), { agent: 'codex', state: 'unknown', why: 'cswap supports claude only' });
});

await test('read: an ok account without a 5-hour window has not started it, one without a 7-day window is unreadable alone', async () => {
  const listed = list(
    { number: 1, active: true, usageStatus: 'ok', usageAgeSeconds: 30, usage: { sevenDay: SEVEN } },
    { number: 2, active: false, usageStatus: 'ok', usageAgeSeconds: 30, usage: { fiveHour: FIVE } },
  );
  const reading = await read(fake(LINES, listed), { agent: 'claude' });
  assert.deepEqual(reading.state === 'read' && reading.accounts.map(({ status, five, seven }) => ({ status, five, seven })), [
    { status: 'ok', five: { pct: 0, resetsAt: null }, seven: { pct: 61.5, resetsAt: Date.UTC(2026, 11, 20, 8) } },
    { status: 'unreadable', five: null, seven: null },
  ]);
});

await test('read: names the profile folders only to a CedarLoom that asks for them', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'cswap-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  assert.deepEqual(profileFolders(home, 'linux'), []);
  mkdirSync(join(home, '.claude-swap-backup', 'sessions'), { recursive: true });
  mkdirSync(join(home, '.local', 'share', 'claude-swap', 'sessions'), { recursive: true });
  assert.deepEqual(profileFolders(home, 'darwin'), [`${home}/.claude-swap-backup/sessions`]);
  assert.deepEqual(profileFolders(home, 'linux'), [`${home}/.local/share/claude-swap/sessions`, `${home}/.claude-swap-backup/sessions`]);
  const asked = await read(fake(LINES, list()), { agent: 'claude', profiles: true }, folders);
  assert.deepEqual(asked, { agent: 'claude', state: 'read', accounts: [], profiles: ['/p/sessions'] });
  assert.deepEqual(await read(fake(LINES, list()), { agent: 'claude' }, folders), { agent: 'claude', state: 'read', accounts: [] });
});

await test('check: each account number with its state, or why cswap gave none', async () => {
  const accounts = [
    { id: '1', status: 'ok' },
    { id: '2', status: 'relogin_required' },
    { id: '3', status: 'api_key' },
  ];
  assert.deepEqual(await check(fake(LINES, LISTED), { agent: 'claude' }), { state: 'read', accounts });
  assert.deepEqual(await check(fake(LINES, new Error('Error: locked by work@example.com')), { agent: 'claude' }), { state: 'failed', text: 'Error: locked by <address>' });
  assert.deepEqual(await check(fake(LINES, LISTED), { agent: 'codex' }), { state: 'skipped', text: 'cswap supports claude only' });
});

// p5 and p7: the percent used of the 5-hour and 7-day windows; r5 and r7: the hours to their resets.
type Given = Partial<Omit<Account, 'five' | 'seven'>> & { p5?: number; r5?: number; p7?: number; r7?: number };
const account = (id: number, { p5 = 10, r5 = 4, p7 = 40, r7 = 24, ...more }: Given = {}): Account => ({
  agent: 'claude',
  id: String(id),
  active: false,
  disabled: false,
  status: 'ok',
  age: 30,
  five: { pct: p5, resetsAt: NOW + r5 * HOUR },
  seven: { pct: p7, resetsAt: NOW + r7 * HOUR },
  models: {},
  lines: { fiveHour: 90, weekly: 95 },
  ...more,
});
const picked = (accounts: Account[], options: object = {}): unknown => pick({ usage: { agent: 'claude', accounts }, options: { now: NOW, ...options } }).account;

await test('pick: the highest weekly pace among the accounts under their lines, shared among the workers on each', () => {
  const pool = [
    account(1, { active: true, r7: 120 }), // 55 points in 120 hours
    account(2, { p5: 20, p7: 50, r7: 10 }), // 45 in 10
    account(3, { p5: 90, p7: 10, r7: 5 }), // at its 5-hour line
    account(4, { p5: 0, p7: 20, r7: 25 }), // 75 in 25
    account(5, { disabled: true, p5: 0, p7: 0, r7: 2 }),
    account(6, { status: 'relogin_required', p5: 0, p7: 0, r7: 2 }),
    account(7, { age: 3600, p5: 0, p7: 0, r7: 2 }),
    account(8, { held: true, p5: 0, p7: 0, r7: 2 }),
  ];
  assert.deepEqual(picked(pool), { id: '2', active: false });
  assert.deepEqual(picked(pool, { running: { 2: 1 } }), { id: '4', active: false });
  assert.deepEqual(picked(pool, { running: { 2: 1, 4: 1 } }), { id: '2', active: false });
  assert.deepEqual(picked([account(1, { active: true, disabled: true })]), { id: '1', active: true });
  assert.deepEqual(pick({ usage: { agent: 'codex', accounts: pool }, options: { now: NOW } }), { account: null });
});

await test("pick: a model's week at its line rules an account out for that model alone, and a window past its reset counts as unused", () => {
  const opus = { five: null, seven: { pct: 95, resetsAt: NOW + 10 * HOUR } };
  const pool = [account(1, { active: true, p7: 60, r7: 48 }), account(2, { p7: 20, r7: 10, models: { opus } })];
  assert.deepEqual(picked(pool, { model: 'opus' }), { id: '1', active: true });
  assert.deepEqual(picked(pool, { model: 'sonnet' }), { id: '2', active: false });
  assert.equal(picked([account(1, { p7: 98 }), account(2, { p5: 92, r5: 0.5 }), account(3, { p5: 60, lines: { fiveHour: 60, weekly: 95 } })]), null);
  assert.deepEqual(picked([account(2, { p5: 92, r5: 0 })]), { id: '2', active: false });
});

await test('the program answers as the accounts provider through cswap on PATH, and refuses an account that is no number', (t) => {
  const bin = mkdtempSync(join(tmpdir(), 'cswap-bin-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, 'config.json'), LINES);
  writeFileSync(join(bin, 'list.json'), LISTED);
  writeFileSync(join(bin, 'cswap'), `#!/bin/sh\ncase "$*" in "config list --json") cat '${bin}/config.json' ;; "list --json") cat '${bin}/list.json' ;; *) exit 9 ;; esac\n`);
  chmodSync(join(bin, 'cswap'), 0o755);
  const program = fileURLToPath(new URL('../bin/cswap.mts', import.meta.url));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` };
  const run = (sub: string, input: object): { status: number | null; stdout: string; stderr: string } =>
    spawnSync(process.execPath, [program, 'accounts', sub, JSON.stringify(input)], { encoding: 'utf8', input: '{}\n', env });
  assert.equal(run('check', { agent: 'claude' }).stdout, '{"state":"read","accounts":[{"id":"1","status":"ok"},{"id":"2","status":"relogin_required"},{"id":"3","status":"api_key"}]}\n');
  assert.match(run('read', { agent: 'claude', now: NOW }).stdout, /^\{"agent":"claude","state":"read","accounts":\[\{"agent":"claude","id":"1"/);
  assert.equal(run('pick', { usage: { agent: 'claude', state: 'read', accounts: [account(2)] }, options: { now: NOW } }).stdout, '{"account":{"id":"2","active":false}}\n');
  assert.deepEqual(JSON.parse(run('wrap', { account: '2', args: ['-p', 'go; rm x'] }).stdout), { file: join(bin, 'cswap'), args: ['run', '2', '--require-session', '--', '-p', 'go; rm x'] });
  assert.deepEqual(JSON.parse(run('wrap', { account: '2', args: ['--resume', 'x'], interactive: true }).stdout), { file: join(bin, 'cswap'), args: ['run', '2', '--', '--resume', 'x'] });
  const refused = run('wrap', { account: '--help', args: [] });
  assert.deepEqual([refused.status, refused.stdout, refused.stderr], [1, '', 'the account key must be an account number\n']);
  assert.match(run('switch', {}).stderr, /no accounts subcommand switch/);
  // What a failing cswap prints reaches no answer: a profile folder's name holds the account's address.
  writeFileSync(join(bin, 'cswap'), '#!/bin/sh\necho "$0/sessions/2-work_example.com: denied" >&2\necho "{}"\nexit 3\n');
  assert.equal(run('check', { agent: 'claude' }).stdout, '{"state":"failed","text":"cswap list failed with exit status 3"}\n');
  assert.equal(run('read', { agent: 'claude', now: NOW }).stdout, '{"agent":"claude","state":"unknown","why":"its lines unreadable: cswap config failed with exit status 3","hold":true}\n');
  assert.throws(() => wrap({ account: '2', args: [] }, `relative${delimiter}/nowhere`), /cswap is in no absolute folder of PATH/);
});
