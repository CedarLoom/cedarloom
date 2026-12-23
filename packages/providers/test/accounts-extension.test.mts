import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';

// An accounts provider script: answers each subcommand from answers, by name, with its JSON argument as input.
const provider = (answers: string) => `const [sub, input] = process.argv.slice(2);
const asked = JSON.parse(input);
const answers = { ${answers} };
console.log(JSON.stringify(answers[sub](asked)));
`;
const reading = `read: (a) => ({ agent: a.agent, state: 'read', accounts: [{ agent: a.agent, id: 'a1', active: false, disabled: false, status: 'ok', age: 1, models: {}, five: { pct: 10, resetsAt: null }, seven: { pct: 20, resetsAt: null } }] })`;

test('an extension accounts provider reads, picks and wraps through core\'s schema and checks', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'accounts-ext-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const before = process.env['XDG_STATE_HOME'];
  t.after(() => { if (before === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = before; });
  process.env['XDG_STATE_HOME'] = join(root, 'state');
  const env = { ...process.env };
  installSessionProvider(provider(`${reading}, check: () => ({ state: 'read', accounts: [{ id: 'a1', status: 'ok' }] }), pick: () => ({ account: { id: 'a1', active: false } }), wrap: (a) => ({ file: '/usr/bin/env', args: ['pool', a.account, ...a.args] })`), { id: 'pool', provider: 'acc', capability: 'accounts', env });
  installSessionProvider(provider(`${reading}, pick: () => ({ account: { id: 'elsewhere', active: false } }), wrap: () => ({ file: 'relative', args: [] })`), { id: 'rogue', provider: 'acc', capability: 'accounts', env });
  installSessionProvider(provider(`pick: (a) => ({ account: { id: 'a1', active: !a.usage.accounts[0].active } })`), { id: 'flips', provider: 'acc', capability: 'accounts', env });
  installSessionProvider(provider(`read: () => ({ agent: 'codex', state: 'unknown', why: 'wrong agent' }), wrap: () => ({ file: '/usr/bin/env\\u0000x', args: [] })`), { id: 'other', provider: 'acc', capability: 'accounts', env });
  installSessionProvider(provider(`read: (a) => ({ agent: a.agent, state: 'read', accounts: [{ agent: 'codex', id: 'a1', active: false, disabled: false, status: 'ok', age: 1, models: {}, five: null, seven: null }] })`), { id: 'mixed', provider: 'acc', capability: 'accounts', env });
  const { checkAccounts } = await import('../src/accounts/run.mts');
  const { readAccounts } = await import('@cedarloom/config/provider-reads');
  const { accountsProvider, pickAccount } = await import('../src/accounts/registry.mts');

  const [usage] = readAccounts(['claude'], { claude: 'pool/acc' });
  assert.ok(usage);
  assert.equal(usage.state, 'read');
  assert.equal(usage.reader, 'pool/acc');
  assert.deepEqual(usage.accounts.map((a) => a.id), ['a1']);
  assert.deepEqual(pickAccount('claude', usage, { claude: 'pool/acc' }), { id: 'a1', active: false, provider: 'pool/acc' });
  assert.deepEqual(accountsProvider('pool/acc').wrap?.('a1', ['-p', 'go']), { file: '/usr/bin/env', args: ['pool', 'a1', '-p', 'go'] });
  assert.deepEqual(await checkAccounts('claude', { claude: 'pool/acc' }), { provider: 'pool/acc', state: 'read', accounts: [{ id: 'a1', status: 'ok' }] });

  // A reading of another agent, a picked account the reading does not hold and a wrap's relative file or file with a NUL are refused;
  // a failed reading holds the agent's starts, and a failed check names the provider.
  for (const name of ['other/acc', 'mixed/acc'] as const) {
    const [wrong] = readAccounts(['claude'], { claude: name });
    assert.ok(wrong);
    assert.equal(wrong.state, 'unknown');
    assert.equal(wrong.hold, true);
    assert.match(wrong.why, /answered for another agent/);
  }
  // A whole reading that fails (here on codex's provider, which run.mts refuses) holds the agent on an extension's provider alone.
  assert.deepEqual(readAccounts(['claude', 'codex'], { claude: 'pool/acc', codex: 'unknown' as 'signed-in' }).map((u) => [u.state, u.state === 'read' ? undefined : u.hold]), [['unknown', true], ['unknown', undefined]]);
  const failedCheck = await checkAccounts('claude', { claude: 'other/acc' });
  assert.equal(failedCheck.state, 'failed');
  assert.match(failedCheck.text, /^accounts provider other\/acc check failed/);
  assert.throws(() => accountsProvider('other/acc').wrap?.('a1', []), /output failed schema/);
  assert.throws(() => pickAccount('claude', { ...usage, reader: 'rogue/acc' }, { claude: 'rogue/acc' }), /accounts provider rogue\/acc pick failed: .*picked account elsewhere, which its reading does not hold/);
  // So is a picked account whose active flag differs from the reading's, in either direction.
  const flips = (active: boolean) => () => pickAccount('claude', { ...usage, reader: 'flips/acc', accounts: usage.accounts.map((a) => ({ ...a, active })) }, { claude: 'flips/acc' });
  assert.throws(flips(false), /accounts provider flips\/acc pick failed: .*picked account a1 as active, which its reading holds as not active/);
  assert.throws(flips(true), /accounts provider flips\/acc pick failed: .*picked account a1 as not active, which its reading holds as active/);
  assert.throws(() => accountsProvider('rogue/acc').wrap?.('a1', []), /output failed schema/);
});

test('the session profile folders of a reading replace the ones before, which stay as past ones, and stay after a failed reading', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'accounts-profiles-'));
  const { XDG_STATE_HOME: state, PATH: path } = process.env;
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    if (state === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = state;
    process.env['PATH'] = path;
  });
  process.env['XDG_STATE_HOME'] = join(root, 'state');
  const answer = join(root, 'answer.json');
  installSessionProvider(`import { readFileSync } from 'node:fs';\nconsole.log(readFileSync(${JSON.stringify(answer)}, 'utf8'));\n`, { id: 'pool', provider: 'acc', capability: 'accounts', env: { ...process.env } });
  const { readAccount } = await import('../src/accounts/run.mts');
  const first = join(root, 'first'), second = join(root, 'second'), link = join(root, 'link'), gone = join(root, 'gone');
  mkdirSync(first);
  mkdirSync(second);
  symlinkSync(first, link);
  const read = (reading: object, provider: 'pool/acc' | 'signed-in' = 'pool/acc') => {
    writeFileSync(answer, JSON.stringify({ agent: 'claude', state: 'read', accounts: [], ...reading }));
    return readAccount('claude', { claude: provider });
  };
  const kept = () => JSON.parse(readFileSync(join(root, 'state', 'cedarloom', 'account-profiles.json'), 'utf8'));

  const usage = await read({ profiles: [first, link, gone] });
  assert.equal(usage.state, 'read');
  assert.deepEqual(usage.skipped, [`${link} (not a real folder)`, `${gone} (does not exist)`]);
  await read({ profiles: [second] });
  assert.deepEqual(kept(), { claude: { provider: 'pool/acc', folders: [second], past: [first, link, gone] } });
  assert.equal((await read({ state: 'broken' })).state, 'unknown');
  assert.deepEqual(kept(), { claude: { provider: 'pool/acc', folders: [second], past: [first, link, gone] } });
  // A damaged list names no folder, and the next good reading replaces it.
  const { claudeProjects } = await import('@cedarloom/shared/state');
  for (const damaged of ['{', 'null', '{"claude":{}}', '{"claude":{"provider":"pool/acc"}}']) {
    writeFileSync(join(root, 'state', 'cedarloom', 'account-profiles.json'), damaged);
    assert.equal(claudeProjects({ XDG_STATE_HOME: join(root, 'state'), HOME: root }).length, 1);
    await read({ profiles: [first] });
    assert.deepEqual(kept(), { claude: { provider: 'pool/acc', folders: [first] } });
  }
  // No claude program on PATH: the signed-in reading fails, and still makes the other provider's folders past ones, in no scan.
  process.env['PATH'] = root;
  await read({}, 'signed-in');
  assert.deepEqual(kept(), { claude: { provider: 'pool/acc', folders: [], past: [first] } });
  // A good reading that names none keeps an entry, which tells the cleanup that the provider answered.
  process.env['PATH'] = path;
  writeFileSync(join(root, 'state', 'cedarloom', 'account-profiles.json'), '{}');
  await read({});
  assert.deepEqual(kept(), { claude: { provider: 'pool/acc', folders: [] } });
  // A damaged list is repaired by a failed reading too, which names nothing.
  writeFileSync(join(root, 'state', 'cedarloom', 'account-profiles.json'), '{"claude":{}}');
  process.env['PATH'] = root;
  await read({}, 'signed-in');
  assert.deepEqual(kept(), {});
});
