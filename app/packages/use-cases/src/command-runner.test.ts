import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  envFor,
  execBytesIn,
  execIn,
  invocation,
  onPath,
  sharingReads,
  spawnIn,
  startIn,
  timeoutFor,
} from './command-runner.ts';

describe('onPath', () => {
  it('skips relative PATH folders, where a project could plant the command', () => {
    const files = new Set(['bin/gh', '/usr/bin/gh', '/opt/bin/gh']);
    expect(onPath('gh', 'bin::/usr/bin:/opt/bin', 'linux', (file) => files.has(file))).toBe('/usr/bin/gh');
  });

  it('takes the npm shim only for cedarloom on Windows', () => {
    const files = new Set(['C:\\npm\\cedarloom.cmd', 'C:\\tools\\gh.exe']);
    const runnable = (file: string): boolean => files.has(file);
    expect(onPath('gh', '.;C:\\npm;C:\\tools', 'win32', runnable)).toBe('C:\\tools\\gh.exe');
    expect(onPath('cedarloom', '.;C:\\npm;C:\\tools', 'win32', runnable)).toBe('C:\\npm\\cedarloom.cmd');
    expect(onPath('git', 'C:\\npm', 'win32', (file) => file.endsWith('.cmd'))).toBeNull();
  });
});

describe('timeoutFor', () => {
  it('gives score runs and report longer timeouts than dry runs and other commands', () => {
    expect(timeoutFor('cedarloom', ['score', 'acme/site#7'])).toBe(600_000);
    expect(timeoutFor('cedarloom', ['score', 'acme/site#7', '--dry-run', '--json'])).toBe(120_000);
    expect(timeoutFor('cedarloom', ['score', 'acme/site#7', '--mine', 'good'])).toBe(120_000);
    expect(timeoutFor('cedarloom', ['report', '--json', '--since', '7d'])).toBe(300_000);
    expect(timeoutFor('cedarloom', ['update'])).toBe(300_000);
    expect(timeoutFor('cedarloom', ['scores', '--json', '--since', '7d'])).toBe(120_000);
  });
});

describe('envFor', () => {
  it('marks a cedarloom command as the app, but not start and update, and drops ORCA_PROVIDER_TREE only for update', () => {
    const base = { PATH: '/usr/bin', ORCA_PROVIDER_TREE: 'tree-123' };
    expect(envFor('cedarloom', ['update'], base)).toEqual({ PATH: '/usr/bin' });
    expect(envFor('cedarloom', ['start'], { ...base, CEDARLOOM_ACTOR: 'app' })).toEqual(base);
    expect(envFor('cedarloom', ['status'], base)).toEqual({ ...base, CEDARLOOM_ACTOR: 'app' });
    expect(envFor('git', ['cat-file'], base)).toEqual({ ...base, GIT_NO_LAZY_FETCH: '1' });
  });
});

// A folder holding a cedarloom that runs `script`, and an empty one; both go, and PATH comes back, when the test finishes.
const withCedarloom = (script: string): { bin: string; empty: string } => {
  const bin = mkdtempSync(join(tmpdir(), 'bin-'));
  const empty = mkdtempSync(join(tmpdir(), 'empty-'));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    for (const folder of [bin, empty]) rmSync(folder, { recursive: true });
  });
  if (process.platform === 'win32') {
    writeFileSync(join(bin, 'cedarloom.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0fixture.cjs" %*\r\n`);
    writeFileSync(join(bin, 'fixture.cjs'), script);
  } else {
    writeFileSync(join(bin, 'cedarloom'), `#!/bin/sh\nexec "${process.execPath}" "\${0%/*}/fixture.cjs" "$@"\n`);
    writeFileSync(join(bin, 'fixture.cjs'), script);
    chmodSync(join(bin, 'cedarloom'), 0o755);
  }
  return { bin, empty };
};

it('quotes the Windows shim and refuses characters cmd.exe could reinterpret', () => {
  const file = 'C:\\Program Files\\cedarloom.cmd';
  expect(invocation(file, ['a & b'], 'win32')).toMatchObject({
    args: ['/d', '/v:off', '/s', '/c', '""C:\\Program Files\\cedarloom.cmd" "a & b""'],
  });
  for (const arg of ['%PATH%', '!', '"', 'line\n', 'end\\']) {
    expect(invocation(file, [arg], 'win32')).toEqual({
      refused: expect.stringMatching(/cmd\.exe/),
    });
  }
  expect(invocation('C:\\%temp%\\cedarloom.cmd', [], 'win32')).toEqual({
    refused: expect.stringMatching(/cmd\.exe/),
  });
});

// A cedarloom.cmd in C:\npm reads as runnable, as on Windows, though the files are the host's.
const shim = (file: unknown) => file === 'C:\\npm\\cedarloom.cmd';
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return {
    ...real,
    accessSync: (file: string, mode?: number) => (shim(file) ? undefined : real.accessSync(file, mode)),
    statSync: (file: string, ...rest: never[]) => (shim(file) ? { isFile: () => true } : real.statSync(file, ...rest)),
  };
});

describe('a Windows shim that cmd.exe could reinterpret', () => {
  it('is refused as a command that did not start, by exec, start and spawn alike', async () => {
    const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    onTestFinished(() => platform.mockRestore());
    vi.stubEnv('PATH', 'C:\\npm');
    onTestFinished(() => void vi.unstubAllEnvs());
    const refused = { exitCode: 127, stderr: expect.stringMatching(/cmd\.exe/) };
    expect(await execIn('.')('cedarloom', ['say', '%PATH%'])).toMatchObject(refused);
    expect(await startIn('.')('cedarloom', ['say', '%PATH%'])).toEqual(refused);
    const child = spawnIn('.')('cedarloom', ['say', '%PATH%']);
    if (child === null) throw new Error('cedarloom not found');
    child.stop();
    expect(await child.exited).toEqual(refused);
  });
});

describe('execBytesIn', () => {
  it('answers the bytes a command printed unchanged, and null when it is not on PATH', async () => {
    const { bin, empty } = withCedarloom(
      `process.stdout.write(Buffer.from([137,80,78,71,255,0])); process.stderr.write('refused\\n'); process.exitCode = 2;`,
    );
    vi.stubEnv('PATH', bin);
    expect(await execBytesIn(bin)('cedarloom', ['run', 'artifact'])).toEqual({
      exitCode: 2,
      stdout: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]),
      stderr: 'refused\n',
    });
    vi.stubEnv('PATH', empty);
    expect(await execBytesIn(bin)('cedarloom', ['run', 'artifact'])).toBeNull();
  });
});

describe('spawnIn', () => {
  it('reads lines as they come, writes a line to stdin, and a stop ends the whole process group; null when not on PATH', async () => {
    const { bin, empty } = withCedarloom(`
        const {spawn} = require('node:child_process');
        spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => { require("node:fs").writeFileSync("stopped", ""); process.exit(0); }); console.log(process.pid); setInterval(() => {}, 1000)'], {stdio: ['ignore','inherit','inherit']});
        require('node:readline').createInterface({input: process.stdin}).on('line', line => console.log('got ' + line));
      `);
    vi.stubEnv('PATH', bin);
    const child = spawnIn(bin)('cedarloom', ['ext', 'run']);
    if (child === null) throw new Error('cedarloom not found');
    // A failed step before the stop leaves no process behind.
    onTestFinished(() => child.stop());
    const lines = child.lines[Symbol.asyncIterator]();
    const pid = Number((await lines.next()).value);
    expect(process.kill(pid, 0)).toBe(true);
    child.write('1234');
    expect((await lines.next()).value).toBe('got 1234');
    child.stop();
    expect(await child.exited).toEqual({ exitCode: 1, stderr: '' });
    // Windows ends the tree without a signal the process could see; elsewhere SIGTERM reached the grandchild.
    await vi.waitFor(
      () =>
        process.platform === 'win32'
          ? expect(() => process.kill(pid, 0)).toThrowError(expect.objectContaining({ code: 'ESRCH' }))
          : expect(existsSync(join(bin, 'stopped'))).toBe(true),
      { timeout: 5000 },
    );
    vi.stubEnv('PATH', empty);
    expect(spawnIn(bin)('cedarloom', [])).toBeNull();
  });
});

describe('startIn', () => {
  it('starts the command in cwd with its arguments, and null when it is not on PATH', async () => {
    const { bin, empty } = withCedarloom(
      `require('node:fs').writeFileSync('started', process.argv.slice(2).join(' ') + '\\n')`,
    );
    vi.stubEnv('PATH', bin);
    expect(await startIn(bin)('cedarloom', ['bench', 'run', 'default'])).toBe('started');
    await vi.waitFor(() => expect(readFileSync(join(bin, 'started'), 'utf8')).toBe('bench run default\n'), {
      timeout: 5000,
    });
    vi.stubEnv('PATH', empty);
    expect(await startIn(bin)('cedarloom', [])).toBeNull();
  });

  it('fails with what a command that refuses its arguments said', async () => {
    const { bin } = withCedarloom(`process.stderr.write('no task X\\n'); process.exitCode = 1;`);
    vi.stubEnv('PATH', bin);
    expect(await startIn(bin)('cedarloom', ['bench', 'run'])).toEqual({
      exitCode: 1,
      stderr: 'no task X\n',
    });
  });

  it('answers started once a command runs past the first moments', async () => {
    const { bin } = withCedarloom(`setTimeout(() => {process.stderr.write('late\\n'); process.exitCode = 1;}, 4000)`);
    vi.stubEnv('PATH', bin);
    // Outside bin: Windows cannot remove a folder that a running process has as its working folder.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    const started = startIn(tmpdir())('cedarloom', ['bench', 'run']);
    vi.runAllTimers();
    expect(await started).toBe('started');
  });
});

describe('execIn stdin', () => {
  it('pipes optional input to stdin, closes it, and ignores EPIPE when the child exits early', async () => {
    const { bin } = withCedarloom(
      `if (process.argv[2] === 'early') { process.stderr.write('nope\\n'); process.exitCode = 3; } else process.stdin.pipe(process.stdout);`,
    );
    vi.stubEnv('PATH', bin);
    expect(await execIn(bin)('cedarloom', ['echo'], '{"ok":true}\n')).toEqual({
      exitCode: 0,
      stdout: '{"ok":true}\n',
      stderr: '',
    });
    expect(await execIn(bin)('cedarloom', ['early'], 'x'.repeat(4 * 1024 * 1024))).toEqual({
      exitCode: 3,
      stdout: '',
      stderr: 'nope\n',
    });
  });
});

describe('execIn stopped by its signal', () => {
  it('ends the command and what it started, which then counts as failed', async () => {
    // The grandchild ignores SIGTERM, so only a SIGKILL to the group ends it.
    const grandchild = `process.on('SIGTERM', () => {}); require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000);`;
    const { bin, empty } = withCedarloom(
      `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}, process.argv[2]]); setInterval(() => {}, 1000);`,
    );
    vi.stubEnv('PATH', bin);
    const file = join(empty, 'pid');
    const left = new AbortController();
    const run = execIn(tmpdir())('cedarloom', [file], undefined, left.signal);
    const pid = await vi.waitFor(() => {
      const written = Number(existsSync(file) && readFileSync(file, 'utf8'));
      if (written === 0) throw new Error('not started');
      return written;
    }, 5000);
    left.abort();
    expect(await run).toEqual({ exitCode: 130, stdout: '', stderr: '' });
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow('ESRCH'), 10_000);
  }, 20_000);
});

describe('stopCommands', () => {
  it('lets a running update end, as one stopped halfway can leave no plugin or watcher', async () => {
    const { bin, empty } = withCedarloom(
      `const { writeFileSync } = require('node:fs'); writeFileSync('begun', ''); setTimeout(() => writeFileSync('ended', ''), 1000);`,
    );
    vi.stubEnv('PATH', bin);
    // A runner of its own: once stopped, it starts no other command.
    vi.resetModules();
    const runner = await import('./command-runner.ts');
    const update = runner.execIn(empty)('cedarloom', ['update']);
    await vi.waitFor(() => expect(existsSync(join(empty, 'begun'))).toBe(true), 5000);
    await runner.stopCommands();
    expect(existsSync(join(empty, 'ended'))).toBe(true);
    expect(await update).toEqual({ exitCode: 0, stdout: '', stderr: '' });
  });
});

// The runs started, each by its folder and arguments, and how to end the oldest one still running.
const started = () => {
  const runs: string[] = [];
  const ends: (() => void)[] = [];
  const execute = sharingReads((cwd) => (_command, args) => {
    runs.push([cwd, ...args].join(' '));
    const stdout = `run ${runs.length}`;
    return new Promise((resolve) => ends.push(() => resolve({ exitCode: 0, stdout, stderr: '' })));
  });
  return { runs, end: () => ends.shift()?.(), execute };
};

describe('sharingReads', () => {
  it('gives equal reads at once one run, and a read after it, of other arguments or in another folder its own', async () => {
    const { runs, end, execute } = started();
    const both = Promise.all([
      execute('/home')('cedarloom', ['tasks', '--json']),
      execute('/home')('cedarloom', ['tasks', '--json']),
    ]);
    void execute('/clone')('cedarloom', ['tasks', '--json']);
    void execute('/home')('cedarloom', ['health', '--json']);
    end();
    expect((await both).map((done) => done?.stdout)).toEqual(['run 1', 'run 1']);
    void execute('/home')('cedarloom', ['tasks', '--json']);
    expect(runs).toEqual(['/home tasks --json', '/clone tasks --json', '/home health --json', '/home tasks --json']);
  });

  it('starts a new read after a change that ended while the read before it ran', async () => {
    const { runs, end, execute } = started();
    const change = execute('/home')('cedarloom', ['attention', 'seen', 'a']);
    void execute('/home')('cedarloom', ['attention', 'list', '--json']);
    end();
    await change;
    void execute('/home')('cedarloom', ['attention', 'list', '--json']);
    expect(runs).toEqual(['/home attention seen a', '/home attention list --json', '/home attention list --json']);
  });

  it('never shares a change', () => {
    const { runs, execute } = started();
    void execute('/home')('cedarloom', ['poll']);
    void execute('/home')('cedarloom', ['poll']);
    expect(runs).toEqual(['/home poll', '/home poll']);
  });

  it('never shares a read of the accounts, which a sign-in may have changed since it began', () => {
    const { runs, execute } = started();
    void execute('/home')('cedarloom', ['accounts', '--json']);
    void execute('/home')('cedarloom', ['accounts', '--json']);
    expect(runs).toEqual(['/home accounts --json', '/home accounts --json']);
  });
});
