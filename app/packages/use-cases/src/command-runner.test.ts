import { describe, expect, it } from 'vitest';
import { envFor, onPath, timeoutFor } from './command-runner.ts';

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
  it('drops ORCA_PROVIDER_TREE only for cedarloom update when it is set', () => {
    const base = { PATH: '/usr/bin', ORCA_PROVIDER_TREE: 'tree-123' };
    expect(envFor('cedarloom', ['update'], base)).toEqual({ PATH: '/usr/bin' });
    expect(envFor('cedarloom', ['update'], { PATH: '/usr/bin' })).toBeUndefined();
    expect(envFor('cedarloom', ['status'], base)).toBeUndefined();
    expect(envFor('gh', ['update'], base)).toBeUndefined();
  });
});
