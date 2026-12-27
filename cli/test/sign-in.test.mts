import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { CLI, parses, setup } from './fixtures.mts';

const CODE = 'c0de-5ecret#state', TOKEN = 'tok-5ecret';
const LINK = 'https://claude.com/cai/oauth/authorize?state=s1';

// A home whose claude and codex print what a sign-in prints, a token too, and note their arguments and each line they read; the code
// "wrong#1" is refused with the code in the error.
function machine() {
  const { home, env } = setup('{}\n'), bin = join(home, 'bin'), args = join(home, 'args.log'), read = join(home, 'read.log');
  mkdirSync(bin);
  const program = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${args}'\n${body}`, { mode: 0o755 });
  program('claude', `case "$*" in
  'auth status --json') echo '{"loggedIn": true, "email": "someone@example.com", "token": "${TOKEN}"}';;
  'auth login') echo "Opening browser, token ${TOKEN}"; echo "visit: ${LINK}"; printf 'Paste code here if prompted > '
    read -r code; echo "$code" >> '${read}'
    if [ "$code" = 'wrong#1' ]; then echo "Invalid code $code ${TOKEN}" >&2; exit 1; fi;;
  *) exit 1;;
esac
`);
  program('codex', `case "$*" in
  'login status') echo 'Not logged in' >&2; exit 1;;
  login) echo 'Starting local login server on http://localhost:1455.' >&2; echo 'https://auth.openai.com/oauth/authorize?state=s2' >&2; echo $$ > '${home}/pid'; exec sleep 60;;
  *) exit 1;;
esac
`);
  const start = (...words: string[]) => {
    const child = spawn(process.execPath, [CLI, ...words], { env: { ...env, PATH: `${bin}${delimiter}${env['PATH']}` } });
    const said = { stdout: '', stderr: '' };
    child.stdout.setEncoding('utf8').on('data', (d: string) => { said.stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { said.stderr += d; });
    const ended = once(child, 'close').then(([status]) => ({ status: status as number, ...said }));
    return { child, said, ended };
  };
  const ran = (input: string, ...words: string[]) => { const { child, ended } = start(...words); child.stdin.end(input); return ended; };
  return { home, args, read, start, ran };
}
const linesOf = (stdout: string) => stdout.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);

test('sign-in: its arguments, and a call without the confirmation or a known agent refused', async () => {
  await parses([
    [['sign-in', 'claude', '--confirm'], { name: 'sign-in', agent: 'claude', args: ['claude', '--confirm'] }],
    [['sign-in', '--json', '--confirm', 'codex'], { name: 'sign-in', agent: 'codex', args: ['codex', '--confirm', '--json'] }],
  ], [['sign-in'], ['sign-in', 'claude'], ['sign-in', 'other', '--confirm'], ['sign-in', 'claude', 'codex', '--confirm'], ['sign-in', 'claude', '--confirm', '--code', 'x']]);
});

test('sign-in: the code reaches the command\'s standard input alone, and no code or token an argument, the output, an error or the history', async () => {
  const { args, read, ran } = machine();
  const done = await ran(`${JSON.stringify(CODE)}\n`, 'sign-in', 'claude', '--confirm', '--json');
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(linesOf(done.stdout), [
    { progress: `Open this link in a browser on this machine and sign in: ${LINK}` },
    { ask: 'Enter the code if the sign-in page shows one.' },
    { output: { done: 'Claude Code is signed in.' } },
  ]);
  const refused = await ran('"wrong#1"\n', 'sign-in', 'claude', '--confirm', '--json');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /claude auth login ended with exit status 1/);
  const unread = await ran(`${CODE}\n`, 'sign-in', 'claude', '--confirm', '--json');
  assert.equal(unread.status, 1);
  assert.match(unread.stderr, /no sign-in code came/);
  assert.equal(readFileSync(read, 'utf8'), `${CODE}\nwrong#1\n`);
  const history = await ran('', 'history', '--json'), accounts = await ran('', 'accounts', '--json');
  assert.deepEqual((JSON.parse(history.stdout) as { command: string; target: string; outcome: string }[]).map((e) => [e.command, e.target, e.outcome]), [['sign-in', 'claude', 'refused'], ['sign-in', 'claude', 'refused'], ['sign-in', 'claude', 'ok']]);
  const agents = (JSON.parse(accounts.stdout) as { agents: { agent: string; signIn: unknown }[] }).agents;
  assert.deepEqual(agents.filter((a) => ['claude', 'codex'].includes(a.agent)).map((a) => a.signIn), [
    { state: 'signed-in', command: 'claude auth login', app: true },
    { state: 'signed-out', command: 'codex login', app: true },
  ]);
  const all = [readFileSync(args, 'utf8'), ...[done, refused, unread, history, accounts].flatMap(({ stdout, stderr }) => [stdout, stderr])].join('\n');
  for (const secret of [CODE, 'wrong#1', TOKEN, 'someone@example.com']) assert.ok(!all.includes(secret), secret);
});

test('sign-in: a stop ends the agent\'s command, and so does the end of its standard input', async () => {
  for (const stop of [(child: ReturnType<typeof spawn>) => child.kill('SIGTERM'), (child: ReturnType<typeof spawn>) => child.stdin!.end()]) {
    const { home, start } = machine(), { child, said, ended } = start('sign-in', 'codex', '--confirm', '--json');
    while (!said.stdout.includes('auth.openai.com')) await Promise.race([once(child.stdout, 'data'), ended.then((e) => assert.fail(e.stderr))]);
    assert.ok(existsSync(join(home, 'pid')));
    const pid = Number(readFileSync(join(home, 'pid'), 'utf8'));
    stop(child);
    assert.notEqual((await ended).status, 0);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  }
});
