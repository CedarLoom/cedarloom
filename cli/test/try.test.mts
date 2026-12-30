import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as after } from 'node:timers/promises';
import { CLI, parses, setup } from './fixtures.mts';

// The server a pull request starts: it notes its environment and a second process in a session of its own, which outlives a kill of the group.
const SERVER = `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
const [port, out] = process.argv.slice(2);
const left = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
writeFileSync(out, JSON.stringify({ pids: [process.pid, left.pid], cwd: process.cwd(), env: Object.keys(process.env), token: process.env.GH_TOKEN ?? null }));
process.on('SIGTERM', () => {});
createServer((_, answer) => answer.end('hello')).listen(Number(port), '127.0.0.1');
`;

// A machine whose gh gives pull request 5 of acme/site from pull.json and no deployment of it, and whose git reads that repository from a folder with the branch
// topic; the user config's commands note that they ran, then start the server. open and xdg-open note the page.
function machine(pull: object = {}, commands?: (home: string) => string[][]) {
  const { home, file, env } = setup('{}\n'), bin = join(home, 'bin'), origin = join(home, 'origin');
  const ran = join(home, 'ran.log'), server = join(home, 'server.json'), opened = join(home, 'opened.log');
  mkdirSync(bin);
  mkdirSync(origin);
  const program = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  program('gh', `case "$2" in graphql) cat '${join(home, 'deployments.json')}' ;; *) cat '${join(home, 'pull.json')}' ;; esac`);
  writeFileSync(join(home, 'deployments.json'), '{"data":{"repository":{"object":{"deployments":{"nodes":[]}}}}}');
  for (const name of ['open', 'xdg-open']) program(name, `echo "$1" >> '${opened}'`);
  program('note', `echo ran >> '${ran}'`);
  const git = (...args: string[]) => {
    const out = spawnSync('git', ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.trim();
  };
  git('init', '--quiet', '--initial-branch=topic');
  writeFileSync(join(origin, 'server.mjs'), SERVER);
  git('add', '.');
  git('commit', '--quiet', '-m', 'one');
  const commit = git('rev-parse', 'HEAD');
  writeFileSync(join(home, '.gitconfig'), `[url "file://${origin}"]\n\tinsteadOf = https://github.com/acme/site.git\n`);
  writeFileSync(file, JSON.stringify({ repos: { 'acme/site': { try: commands?.(home) ?? [['note'], [process.execPath, 'server.mjs', '{port}', server]] } } }));
  writeFileSync(join(home, 'pull.json'), JSON.stringify({ number: 5, url: 'https://github.com/acme/site/pull/5', state: 'OPEN', title: 'A new page', author: { login: 'kim' }, body: '', headRefName: 'topic', headRefOid: commit, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeStateStatus: 'CLEAN', reviewDecision: '', autoMergeRequest: null, createdAt: '2026-01-01T00:00:00Z', closedAt: null, mergedAt: null, mergeCommit: null, ...pull }));
  const start = () => {
    const child = spawn(process.execPath, [CLI, 'try', 'acme/site#5', '--json'], { env: { ...env, GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GH_TOKEN: 's3cret', PATH: `${bin}${delimiter}${env['PATH']}` } });
    const said = { stdout: '', stderr: '' };
    child.stdout.setEncoding('utf8').on('data', (d: string) => { said.stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { said.stderr += d; });
    const ended = once(child, 'close').then(([status]) => ({ status: status as number, ...said }));
    const until = async (what: string) => { while (!said.stdout.includes(what)) await Promise.race([once(child.stdout, 'data'), ended.then((e) => assert.fail(e.stderr))]); };
    return { child, ended, until };
  };
  const folders = () => { try { return readdirSync(join(home, 'state', 'cedarloom', 'try')); } catch { return []; } };
  return { ran, server, opened, git, commit, start, folders };
}
const linesOf = (stdout: string) => stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('try: its arguments', async () => {
  await parses([
    [['try', 'acme/site#5'], { name: 'try', target: 'acme/site#5', args: ['acme/site#5'] }],
    [['try', '--json', 'acme/site#5'], { name: 'try', target: 'acme/site#5', args: ['acme/site#5', '--json'] }],
  ], [['try'], ['try', 'ACME-5'], ['try', 'acme/site'], ['try', 'acme/site#5', 'acme/site#6'], ['try', 'acme/site#5', '--yes']]);
});

test('try: a pull request of a fork, one that moved on, and one not confirmed by its commit run nothing and leave no folder', async () => {
  const fork = machine({ isCrossRepository: true }), forked = fork.start();
  forked.child.stdin.end(`"${fork.commit}"\n`);
  const refused = await forked.ended;
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /acme\/site#5 comes from a fork/);
  assert.doesNotMatch(refused.stdout, /"ask"/);

  const moved = machine(), late = moved.start();
  await late.until('"ask"');
  moved.git('commit', '--quiet', '--allow-empty', '-m', 'two');
  late.child.stdin.write(`"${moved.commit}"\n`);
  const stale = await late.ended;
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, new RegExp(`the pull request is at ${moved.git('rev-parse', 'HEAD')} now, not at ${moved.commit} as shown`));

  const other = machine(), wrong = other.start();
  wrong.child.stdin.write('"yes"\n');
  const unconfirmed = await wrong.ended;
  assert.equal(unconfirmed.status, 1);
  assert.match(unconfirmed.stderr, /not confirmed: nothing ran/);

  for (const { ran, folders } of [fork, moved, other]) {
    assert.ok(!existsSync(ran));
    assert.deepEqual(folders(), []);
  }
});

test('try: it shows what it runs, opens the page once the port answers, and a stop leaves no process and no folder', async () => {
  // At once, since the server ignores SIGTERM and each stop waits for it.
  await Promise.all([(child: ReturnType<typeof spawn>) => child.kill('SIGINT'), (child: ReturnType<typeof spawn>) => child.stdin!.end(), (child: ReturnType<typeof spawn>) => child.kill('SIGKILL')].map(async (stop) => {
    const { ran, server, opened, commit, start, folders } = machine(), { child, ended, until } = start();
    await until('"ask"');
    assert.ok(!existsSync(ran));
    assert.deepEqual(folders(), []);
    child.stdin.write(`"${commit}"\n`);
    await until('"url"');
    while (!existsSync(opened)) await after(20);
    const { pids, cwd, env, token } = JSON.parse(readFileSync(server, 'utf8')) as { pids: number[]; cwd: string; env: string[]; token: string | null };
    assert.ok(pids.every(runs));
    assert.equal(folders().length, 1);
    assert.ok(cwd.endsWith(join('try', folders()[0]!)));
    assert.equal(token, null);
    assert.ok(!env.some((name) => /^(?:XDG_|CLAUDE|CODEX)/.test(name)), env.join(' '));
    stop(child);
    const { status, stdout } = await ended;
    // The command killed says nothing more; the script it started cleans up on its own.
    if (child.signalCode === null) assert.equal(status, 0);
    for (let i = 0; i < 200 && (pids.some(runs) || folders().length); i++) await after(100);
    assert.deepEqual(pids.filter(runs), []);
    assert.deepEqual(folders(), []);
    const [ask, page] = linesOf(stdout);
    assert.deepEqual([ask?.['author'], ask?.['commit'], ask?.['commands']], ['kim', commit, [['note'], [process.execPath, 'server.mjs', '{port}', server]]]);
    assert.match(String(ask?.['ask']), /outside any sandbox/);
    assert.equal(readFileSync(opened, 'utf8').trim(), page?.['url']);
    assert.match(String(page?.['url']), /^http:\/\/localhost:\d+$/);
  }));
});

test('try: a command that fails ends the run before the next one', async () => {
  const { ran, commit, start, folders } = machine({}, () => [['false'], ['note']]), { child, ended } = start();
  child.stdin.write(`"${commit}"\n`);
  const { status, stderr } = await ended;
  assert.equal(status, 1);
  assert.match(stderr, /\["false"\] ended with exit status 1/);
  assert.ok(!existsSync(ran));
  assert.deepEqual(folders(), []);
});
