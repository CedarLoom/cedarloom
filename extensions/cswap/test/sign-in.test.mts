import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { addKey, type Cswap, type Io, signInAgain, signInNew } from '../lib/sign-in.mts';
import { LIST } from './fixtures.mts';

const LINK = 'https://claude.com/cai/oauth/authorize?code=true&state=s1';
const KEY = 'sk-ant-api03-abcDEF_123-xyz';

const stream = () => Object.assign(new EventEmitter(), { setEncoding: () => undefined });

/**
 * A cswap whose quick commands answer from `lists` in turn and whose spawned command `script` drives: `started` records
 * each spawned argument list, `typed` its standard input, `signals` its kills.
 */
function fakeCswap(lists: string[], script: (child: ReturnType<typeof makeChild>) => void) {
  const ran: string[] = [];
  const started: string[][] = [];
  const children: ReturnType<typeof makeChild>[] = [];
  const cswap: Cswap = {
    run: async (args) => {
      ran.push(args.join(' '));
      return lists.shift() ?? LIST;
    },
    spawn: (args) => {
      started.push([...args]);
      const child = makeChild();
      children.push(child);
      queueMicrotask(() => script(child));
      return child;
    },
  };
  return { cswap, ran, started, children };
}

function makeChild() {
  const typed: string[] = [];
  const signals: string[] = [];
  const child = Object.assign(new EventEmitter(), {
    stdout: stream(),
    stderr: stream(),
    stdin: Object.assign(new EventEmitter(), { write: (data: string) => typed.push(data), end: () => typed.push('<end>') }),
    kill: (signal: string) => signals.push(signal),
    typed,
    signals,
    print: (name: 'stdout' | 'stderr', text: string) => child[name].emit('data', text),
    exit: (code: number | null) => child.emit('close', code),
  });
  return child;
}

/** An `ext run` that answers each reply from `replies` and records every line the action says. */
function fakeIo(replies: unknown[]) {
  const said: unknown[] = [];
  const io: Io = { say: (line) => said.push(line), reply: async () => replies.shift() };
  return { io, said };
}

/** A sign-in that prints the link and exits 0 once the code came. */
function signedIn(child: ReturnType<typeof makeChild>) {
  child.print('stdout', `${LINK}\n`);
  setTimeout(() => child.exit(0), 5);
}

const RENEWED = LIST.replace('"relogin_required"', '"ok"').replace('2026-12-01T09:00:00Z', '2099-01-01T00:00:00Z');

await test('login: signs in again with cswap login N, says the link without the address it holds, types the code and checks the account after', async () => {
  const { cswap, ran, started, children } = fakeCswap([LIST, RENEWED], (child) => {
    child.print('stdout', `Open the link below.\n${LINK}&login_hint=work%40example.com\n`);
    setTimeout(() => child.exit(0), 5);
  });
  const { io, said } = fakeIo([' abc#123 ']);
  assert.deepEqual(await signInAgain(cswap, io, { row: '2' }), { done: 'Account 2 is signed in again.' });
  assert.deepEqual(started, [['login', '2']]);
  assert.deepEqual(children[0]?.typed, ['abc#123\n']);
  assert.deepEqual(said, [
    { progress: `Open this link in a browser window where account 2 can sign in, a private window if another account is signed in there: ${LINK}` },
    { ask: 'Enter the code the sign-in page shows.' },
  ]);
  assert.deepEqual(ran, ['list --json', 'list --json']);
});

await test('login: refuses an account that needs no new sign-in before cswap login starts, and fails one still needing it after', async () => {
  const healthy = fakeCswap([LIST], () => {});
  await assert.rejects(signInAgain(healthy.cswap, fakeIo([]).io, { row: '1' }), /account 1 does not need a new sign-in/);
  assert.deepEqual(healthy.started, []);
  const still = fakeCswap([LIST, LIST], (child) => {
    child.print('stderr', `${LINK}\n`);
    setTimeout(() => child.exit(0), 5);
  });
  await assert.rejects(signInAgain(still.cswap, fakeIo(['abc']).io, { row: '2' }), /cswap still reports that account 2 needs a new sign-in/);
});

await test('add-login: runs cswap login without a slot, and a sign-in without a code, ended by cswap or storing nothing fails with its error, address hidden', async () => {
  const done = fakeCswap([LIST, RENEWED], signedIn);
  assert.deepEqual(await signInNew(done.cswap, fakeIo(['abc']).io), { done: 'cswap added or renewed the account that signed in.' });
  assert.deepEqual(done.started, [['login']]);
  // cswap exits 0 having stored nothing: the list is the same after.
  const kept = fakeCswap([LIST, LIST], signedIn);
  await assert.rejects(signInNew(kept.cswap, fakeIo(['abc']).io), /cswap added no account/);
  // A new login in a slot cswap had: only its expiry changes.
  const updated = fakeCswap([LIST, LIST.replace('2027-01-30T09:00:00Z', '2027-02-28T09:00:00Z')], signedIn);
  assert.deepEqual(await signInNew(updated.cswap, fakeIo(['abc']).io), { done: 'cswap added or renewed the account that signed in.' });

  // cswap fails after the link, before any code came: its own error, not a missing code.
  const ended = fakeCswap([], (child) => {
    child.print('stdout', `${LINK}\n`);
    child.print('stderr', "Error: Claude Code's sign-in did not complete (exit 1)\n");
    setTimeout(() => child.exit(1), 5);
  });
  await assert.rejects(signInNew(ended.cswap, { say: () => {}, reply: () => new Promise(() => {}) }), { message: "Error: Claude Code's sign-in did not complete (exit 1)" });

  // Replies end without a code: the sign-in is stopped, and its clean exit is no success.
  const noCode = fakeCswap([], (child) => {
    child.print('stdout', `${LINK}\n`);
    child.kill = (signal: string) => {
      child.signals.push(signal);
      setTimeout(() => child.exit(0), 1);
      return 1;
    };
  });
  await assert.rejects(signInNew(noCode.cswap, fakeIo([]).io), /no sign-in code came/);
  assert.deepEqual(noCode.children[0]?.signals, ['SIGINT']);
  // A reply that fails stops cswap too, instead of leaving it waiting for the code.
  const badReply = fakeCswap([], (child) => child.print('stdout', `${LINK}\n`));
  const failing: Io = { say: () => {}, reply: () => Promise.reject(new Error('a reply must be one JSON line')) };
  await assert.rejects(signInNew(badReply.cswap, failing), /a reply must be one JSON line/);
  assert.deepEqual(badReply.children[0]?.signals, ['SIGINT']);

  const failed = fakeCswap([], (child) => {
    child.print('stderr', 'Error: You signed in as other@example.com but cswap has it as Account 1.\n');
    child.exit(1);
  });
  await assert.rejects(signInNew(failed.cswap, fakeIo([]).io), { message: 'Error: You signed in as <address> but cswap has it as Account 1.' });
});

await test('add-key: asks for the key and types it into cswap add-token - alone: no argument or line holds it', async () => {
  const { cswap, started, children } = fakeCswap([], (child) => child.exit(0));
  const { io, said } = fakeIo([` ${KEY} `]);
  assert.deepEqual(await addKey(cswap, io), { done: 'cswap added the key as a new account.' });
  assert.deepEqual(started, [['add-token', '-']]);
  assert.deepEqual(children[0]?.typed, [`${KEY}\n`, '<end>']);
  assert.deepEqual(said, [{ ask: 'Paste the API key or setup-token.' }]);
  assert.equal(JSON.stringify([started, said]).includes(KEY), false);
});

await test('add-key: hides the key in cswap error, and refuses a reply that is not one line without spaces before cswap starts', async () => {
  const refused = fakeCswap([], (child) => {
    child.print('stderr', `Error: ${KEY} is a claude.ai session key (a@example.com)\n`);
    child.exit(1);
  });
  await assert.rejects(addKey(refused.cswap, fakeIo([KEY]).io), { message: 'Error: <key> is a claude.ai session key (<address>)' });
  const none = fakeCswap([], () => {});
  await Promise.all(
    [undefined, '', `${KEY} --email x@example.com`, `${KEY}\nsecond`, 42].map((reply) =>
      assert.rejects(addKey(none.cswap, fakeIo([reply]).io), /the key must be one line without spaces/),
    ),
  );
  assert.deepEqual(none.started, []);
});
