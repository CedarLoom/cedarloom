// The command line itself: help, no command and an unknown one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLI, parses, setup } from './fixtures.mts';

test('cedarloom: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['--help'], { name: 'help' }],
  ], [
    [], ['begin']
  ]);
});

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

test('cedarloom: a wrong command line and <command> --help name that command alone, where all commands would bury it', () => {
  const { cli } = setup('{}\n');
  const rows = (text: string) => text.split('\n').flatMap((l) => /^ {2}([a-z][a-z-]*)/.exec(l)?.[1] ?? []);
  const wrong = cli('watch');
  assert.deepEqual([wrong.status, rows(wrong.stderr)], [2, ['watch', 'watch', 'watch', 'watch']]);
  assert.deepEqual([cli('wtach').status, rows(cli('wtach').stderr)], [2, []]);
  const help = cli('stop', '--help');
  assert.deepEqual([help.status, rows(help.stdout)], [0, ['stop']]);
});

test('cli: a command whose reader closes the pipe ends quietly, whether it, a script of the plugin or tail writes the output', async () => {
  const { home, env } = setup('{}');
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'watcher.log'), 'a line\n'.repeat(50_000));
  for (const args of [['health'], ['guard', 'list'], ['logs', '-n', '50000']]) {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.destroy();
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    const [status] = await once(child, 'close');
    assert.deepEqual([status, stderr], [0, ''], args.join(' '));
  }
});
