// The command line itself: help, no command and an unknown one.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from '../src/commands.mts';
import { CLI, fakeHost, setup } from './fixtures.mts';

test('cedarloom --json: wrong arguments print the usage error document, and without --json nothing on stdout', () => {
  const { cli } = setup('{}\n');
  const wrong = cli('capabilities', '--json', 'more');
  assert.deepEqual([wrong.status, wrong.stdout], [2, '{"error":{"code":"usage","params":{"reason":"capabilities --json"}}}\n']);
  const plain = cli('capabilities');
  assert.deepEqual([plain.status, plain.stdout], [2, '']);
  // Arguments only the plugin's script checks.
  for (const args of [['issue', 'edit', 'o/r#5'], ['claim', 'nope', '--owner', 'me'], ['proposals', 'dismiss', 'nope']]) {
    const refused = cli(...args, '--json');
    assert.deepEqual([refused.status, JSON.parse(refused.stdout).error.code], [2, 'usage'], args.join(' '));
  }
});

test('cli: a script of the plugin finishes its work after the reader closes the pipe, and its failure stays the exit status', async () => {
  const { home, env } = setup('{}');
  fakeHost(home, () => undefined);
  // In the place of the script kaizen forwards to: more output than a pipe holds, then its work, then a failure.
  const monitor = join(home, 'host', 'packages', 'monitor'), done = join(home, 'done');
  rmSync(monitor);
  mkdirSync(join(monitor, 'src'), { recursive: true });
  writeFileSync(join(monitor, 'src', 'improve.mts'), `import { writeFileSync } from 'node:fs';
process.stdout.write('a line\\n'.repeat(500_000), () => { writeFileSync(${JSON.stringify(done)}, 'done'); process.exitCode = 3; });
`);
  const child = spawn(process.execPath, [CLI, 'kaizen', 'improve', 'rank'], { cwd: home, env, stdio: ['ignore', 'pipe', 'ignore'] });
  child.stdout.destroy();
  const [status] = await once(child, 'close');
  assert.deepEqual([status, readFileSync(done, 'utf8')], [3, 'done']);
});

test('cli: a Node.js too old for engines is named with the versions needed, and one that fits runs', () => {
  const { env } = setup('{}');
  const on = (version: string) => spawnSync(process.execPath, ['--import', `data:text/javascript,Object.defineProperty(process.versions,'node',{value:'${version}'})`, CLI, '--version'], { env, encoding: 'utf8' });
  const old = on('20.19.0');
  assert.deepEqual([old.status, old.stdout, old.stderr], [1, '', 'cedarloom needs Node.js >=22.18.0 <23 || >=24.3.0, found 20.19.0\n']);
  const fits = on('22.18.0');
  assert.deepEqual([fits.status, fits.stderr], [0, '']);
  assert.match(fits.stdout, /^\d+\.\d+\.\d+/);
});

test('cli: --help before a -- prints help and runs nothing, whatever stands beside it', async () => {
  const names = readdirSync(new URL('../src/commands/', import.meta.url)).map((f) => f.replace(/\.mts$/, ''));
  assert.ok(names.length > 40, String(names.length));
  for (const name of names) for (const help of ['--help', '-h']) {
    assert.deepEqual((await parse([name, 'add', 'o/r', help, '--wrong'])).command, { name: `${name} help` }, name);
  }
  const { file, cli } = setup('{}\n');
  const run = cli('watch', 'add', 'o/r', '--help');
  assert.deepEqual([run.status, run.stderr, readFileSync(file, 'utf8')], [0, '', '{}\n']);
  assert.match(run.stdout, /watch add <owner\/repo> \[<path>\]/);
});

test('cli: a wrong option is named, never its value', async () => {
  const wrong: [string[], RegExp][] = [
    [['watch', 'add', 'o/r', '--jsn'], /not an option here: --jsn\b/],
    [['watch', 'list', '--jsn'], /not an option here: --jsn\b/],
    [['take', 'o/r#5', '--opne'], /not an option here: --opne\b/],
    [['take', '--opne', 'o/r#5'], /not an option here: --opne\b/],
    [['batch', '--jsn'], /not an option here: --jsn\b/],
    [['queue', '--jsn'], /not an option here: --jsn\b/],
    [['config', 'show', '--jsn'], /not an option here: --jsn\b/],
    [['run', 'show', 'x', '--jsn'], /not an option here: --jsn\b/],
    [['ext', 'list', '--jsn'], /not an option here: --jsn\b/],
    [['gate', 'approve', 'o/r#5', '--haed', 'x'], /not an option here: --haed\b/],
    [['capabilities', '--js'], /not an option here: --js;/],
    [['bench', 'run', '--foo'], /not an option here: --foo\b/],
    [['guard', 'test', '--foo'], /not an option here: --foo\b/],
    [['proposals', '--foo'], /not an option here: --foo\b/],
    [['kaizen', 'auto', '--foo'], /not an option here: --foo\b/],
    [['stop', '--force'], /not an option here: --force\b/],
    [['sign-in', 'claude', '--cnfirm=s3cret'], /not an option here: --cnfirm\b(?!.*s3cret)/],
    [['logs', '--n', '5'], /not an option here: --n;/],
    [['logs', '--since=7d'], /--since must be an argument of its own/],
    [['logs', '--since'], /--since needs a value/],
  ];
  for (const [args, message] of wrong) await assert.rejects(parse(args), { message }, args.join(' '));
});

test('cedarloom --help fits one screen of 24 lines and 80 columns and names real commands; --help --all prints every one', () => {
  const { cli } = setup('{}\n');
  const daily = cli('--help').stdout.trimEnd().split('\n'), all = cli('--help', '--all').stdout;
  assert.ok(daily.length <= 24 && daily.every((l) => l.length <= 80), daily.join('\n'));
  const named = daily.slice(2, -3).flatMap((l) => l.slice(12).split(/ {2,}/, 1)[0]?.match(/^[a-z-]+|(?<=\| )[a-z-]+/g) ?? []);
  assert.deepEqual([named.length, named.filter((n) => !new RegExp(`^ {2}(?:[a-z-]+ \\| )*${n}\\b`, 'm').test(all))], [20, []]);
  for (const other of ['handback', 'triage', 'uninstall']) assert.match(all, new RegExp(`^ {2}${other}\\b`, 'm'));
});
