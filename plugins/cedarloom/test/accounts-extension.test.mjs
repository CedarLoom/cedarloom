import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from './ext-provider.mjs';

// An accounts provider script: answers each subcommand from answers, by name, with its JSON argument as input.
const provider = (answers) => `const [sub, input] = process.argv.slice(2);
const asked = JSON.parse(input);
const answers = { ${answers} };
console.log(JSON.stringify(answers[sub](asked)));
`;
const reading = `read: (a) => ({ agent: a.agent, state: 'read', accounts: [{ agent: a.agent, id: 'a1', active: false, disabled: false, status: 'ok', age: 1, models: {}, five: { pct: 10, resetsAt: null }, seven: { pct: 20, resetsAt: null } }] })`;

test('an extension accounts provider reads, picks and wraps through core\'s schema and checks', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'accounts-ext-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const before = process.env.XDG_STATE_HOME;
  t.after(() => { if (before === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = before; });
  process.env.XDG_STATE_HOME = join(root, 'state');
  const env = { ...process.env };
  installSessionProvider(provider(`${reading}, pick: () => ({ account: { id: 'a1', active: false } }), wrap: (a) => ({ file: '/usr/bin/env', args: ['pool', a.account, ...a.args] })`), { id: 'pool', provider: 'acc', capability: 'accounts', env });
  installSessionProvider(provider(`${reading}, pick: () => ({ account: { id: 'elsewhere', active: false } }), wrap: () => ({ file: 'relative', args: [] })`), { id: 'rogue', provider: 'acc', capability: 'accounts', env });
  installSessionProvider(provider(`read: () => ({ agent: 'codex', state: 'unknown', why: 'wrong agent' })`), { id: 'other', provider: 'acc', capability: 'accounts', env });
  const { readAccounts } = await import('../providers/accounts/run.mts');
  const { accountsProvider, pickAccount } = await import('../providers/accounts/contract.mts');

  const [usage] = readAccounts(['claude'], { claude: 'pool/acc' });
  assert.equal(usage.state, 'read');
  assert.equal(usage.reader, 'pool/acc');
  assert.deepEqual(usage.accounts.map((a) => a.id), ['a1']);
  assert.deepEqual(pickAccount('claude', usage, { claude: 'pool/acc' }), { id: 'a1', active: false, provider: 'pool/acc' });
  assert.deepEqual(accountsProvider('pool/acc').wrap('a1', ['-p', 'go']), { file: '/usr/bin/env', args: ['pool', 'a1', '-p', 'go'] });

  // A reading of another agent, a picked account the reading does not hold and a wrap's relative file are refused.
  const [wrong] = readAccounts(['claude'], { claude: 'other/acc' });
  assert.equal(wrong.state, 'unknown');
  assert.match(wrong.why, /answered for another agent/);
  assert.throws(() => pickAccount('claude', { ...usage, reader: 'rogue/acc' }, { claude: 'rogue/acc' }), /accounts provider rogue\/acc pick failed: .*picked account elsewhere, which its reading does not hold/);
  assert.throws(() => accountsProvider('rogue/acc').wrap('a1', []), /output failed schema/);
});
