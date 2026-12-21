import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { alive, envFor, execBytesIn, execIn, onPath, spawnIn, startIn, timeoutFor } from './command-runner.ts';

describe('onPath', () => {
  it('skips relative PATH folders, where a project could plant the command', () => {
    const files = new Set(['bin/gh', '/usr/bin/gh', '/opt/bin/gh']);
    expect(onPath('gh', 'bin::/usr/bin:/opt/bin', 'linux', (file) => files.has(file))).toBe('/usr/bin/gh');
  });

  it('takes an .exe on Windows, never a .cmd, and gives null when none is found', () => {
    const files = new Set(['C:\\npm\\cedarloom.cmd', 'C:\\tools\\gh.exe']);
    const runnable = (file: string): boolean => files.has(file);
    expect(onPath('gh', '.;C:\\npm;C:\\tools', 'win32', runnable)).toBe('C:\\tools\\gh.exe');
    expect(onPath('cedarloom', '.;C:\\npm;C:\\tools', 'win32', runnable)).toBeNull();
  });
});

describe('timeoutFor', () => {
  it('gives score runs and report longer timeouts than dry runs and other commands', () => {
    expect(timeoutFor('cedarloom', ['score', 'acme/site#7'])).toBe(600_000);
    expect(timeoutFor('cedarloom', ['score', 'acme/site#7', '--dry-run', '--json'])).toBe(120_000);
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
    expect(envFor('gh', ['update'], base)).toBeUndefined();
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
  writeFileSync(join(bin, 'cedarloom'), script);
  chmodSync(join(bin, 'cedarloom'), 0o755);
  return { bin, empty };
};

describe('execBytesIn', () => {
  it.skipIf(process.platform === 'win32')(
    'answers the bytes a command printed unchanged, and null when it is not on PATH',
    async () => {
      const { bin, empty } = withCedarloom("#!/bin/sh\nprintf '\\211PNG\\377\\000'\necho refused >&2\nexit 2\n");
      vi.stubEnv('PATH', bin);
      expect(await execBytesIn(bin)('cedarloom', ['run', 'artifact'])).toEqual({
        exitCode: 2,
        stdout: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]),
        stderr: 'refused\n',
      });
      vi.stubEnv('PATH', empty);
      expect(await execBytesIn(bin)('cedarloom', ['run', 'artifact'])).toBeNull();
    },
  );
});

describe('spawnIn', () => {
  it.skipIf(process.platform === 'win32')(
    'reads lines as they come, writes a line to stdin, and a stop ends the whole process group; null when not on PATH',
    async () => {
      // A cedarloom that starts a child of its own, which writes `stopped` beside the script when SIGTERM reaches it (dash
      // reports its stopped sleep on stderr, which the child drops), says it is ready once the child's trap is set, echoes
      // one line and waits.
      const { bin, empty } = withCedarloom(
        '#!/bin/sh\nmark="$(dirname "$0")/stopped"\n(trap \'echo stopped > "$mark"; exit 0\' TERM; : > "$mark.armed"; while :; do sleep 0.1; done) 2>/dev/null &\nwhile [ ! -e "$mark.armed" ]; do sleep 0.05; done\necho ready\nread line\necho "got $line"\nwait\n',
      );
      vi.stubEnv('PATH', `${bin}:/bin:/usr/bin`);
      const child = spawnIn(bin)('cedarloom', ['ext', 'run']);
      if (child === null) throw new Error('cedarloom not found');
      // A failed step before the stop leaves no process behind.
      onTestFinished(() => child.stop());
      const lines = child.lines[Symbol.asyncIterator]();
      expect((await lines.next()).value).toBe('ready');
      child.write('1234');
      expect((await lines.next()).value).toBe('got 1234');
      child.stop();
      expect(await child.exited).toEqual({ exitCode: 1, stderr: '' });
      await vi.waitFor(() => expect(existsSync(join(bin, 'stopped'))).toBe(true), { timeout: 5000 });
      vi.stubEnv('PATH', empty);
      expect(spawnIn(bin)('cedarloom', [])).toBeNull();
    },
  );
});

describe('startIn', () => {
  it.skipIf(process.platform === 'win32')(
    'starts the command in cwd with its arguments, and null when it is not on PATH',
    async () => {
      const { bin, empty } = withCedarloom('#!/bin/sh\necho "$@" > started\n');
      vi.stubEnv('PATH', bin);
      expect(await startIn(bin)('cedarloom', ['bench', 'run', 'default'])).toBe('started');
      await vi.waitFor(() => expect(readFileSync(join(bin, 'started'), 'utf8')).toBe('bench run default\n'), {
        timeout: 5000,
      });
      vi.stubEnv('PATH', empty);
      expect(await startIn(bin)('cedarloom', [])).toBeNull();
    },
  );

  it.skipIf(process.platform === 'win32')('fails with what a command that refuses its arguments said', async () => {
    const { bin } = withCedarloom('#!/bin/sh\necho "no task X" >&2\nexit 1\n');
    vi.stubEnv('PATH', bin);
    expect(await startIn(bin)('cedarloom', ['bench', 'run'])).toEqual({ exitCode: 1, stderr: 'no task X\n' });
  });

  it.skipIf(process.platform === 'win32')(
    'answers started once a command runs past the first moments',
    async () => {
      const { bin } = withCedarloom('#!/bin/sh\n/bin/sleep 4\necho "late" >&2\nexit 1\n');
      vi.stubEnv('PATH', bin);
      expect(await startIn(bin)('cedarloom', ['bench', 'run'])).toBe('started');
    },
    10_000,
  );
});

describe('alive', () => {
  it('tells a running process from one that ended, and from one that began after the run started', async () => {
    const { pid } = spawnSync(process.execPath, ['-e', '']);
    expect(
      await Promise.all([
        alive(process.pid, new Date().toISOString()),
        alive(pid, new Date().toISOString()),
        alive(process.pid, '2000-01-01T00:00:00.000Z'),
      ]),
    ).toEqual([true, false, false]);
  });
});

describe('execIn stdin', () => {
  it.skipIf(process.platform === 'win32')(
    'pipes optional input to stdin, closes it, and ignores EPIPE when the child exits early',
    async () => {
      const { bin } = withCedarloom('#!/bin/sh\nif [ "$1" = "early" ]; then echo nope >&2; exit 3; fi\n/bin/cat\n');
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
    },
  );
});
