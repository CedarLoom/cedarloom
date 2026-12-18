import { describe, expect, it } from 'vitest';
import { classifyShapeRefusal, cliCompat, compatRefusal, extractCliVersion } from './cli-compat.ts';
import type { Refusal } from './finding.ts';

const shape = (version: string | null, program = 'cedarloom'): Refusal => ({
  code: 'command.shape',
  params: {
    command: program === 'cedarloom' ? 'cedarloom tasks --json' : 'gh search prs --json',
    program,
    field: '$.0.jobs.0.agent',
    version,
  },
});

describe('cli compat version', () => {
  it('accepts only a cedarloom at the app version, ignoring build metadata, and keeps missing and unknown', () => {
    expect(cliCompat({ version: '0.49.0' }, '0.49.0').status).toBe('ok');
    expect(cliCompat({ version: '0.49.0+build.1' }, '0.49.0').status).toBe('ok');
    expect(cliCompat({ version: '0.48.0' }, '0.49.0').status).toBe('mismatch');
    expect(cliCompat({ version: '0.50.0' }, '0.49.0').status).toBe('mismatch');
    expect(cliCompat({ version: '0.49.0-rc.1' }, '0.49.0').status).toBe('mismatch');
    expect(cliCompat('missing', '0.49.0')).toEqual({ status: 'missing', version: null, app: '0.49.0' });
    expect(cliCompat('unknown', '0.49.0')).toEqual({ status: 'unknown', version: null, app: '0.49.0' });
  });

  it('extracts the first semantic version from command output', () => {
    expect(extractCliVersion('2.41.0\n')).toBe('2.41.0');
    expect(extractCliVersion('gh version 2.41.2-rc.1 (abc)\n')).toBe('2.41.2-rc.1');
    expect(extractCliVersion('2.41.0+build.1\n')).toBe('2.41.0');
    expect(extractCliVersion('1.2.3.4\n')).toBeNull();
    expect(extractCliVersion('unknown\n')).toBeNull();
  });
});

describe('cli compat mismatch', () => {
  it('replaces a parse mismatch from cedarloom at another version with cli.mismatch, omitting the raw JSON path', () => {
    const compat = cliCompat({ version: '0.48.0' }, '0.49.0');
    expect(compat).toEqual({ status: 'mismatch', version: '0.48.0', app: '0.49.0' });
    const refusal = classifyShapeRefusal(shape('0.48.0'), '0.49.0');
    expect(refusal).toEqual({ code: 'cli.mismatch', params: { version: '0.48.0', app: '0.49.0' } });
    expect(compatRefusal(compat)).toEqual(refusal);
  });
});

describe('cli compat version equal', () => {
  it('keeps command.shape with the app version when cedarloom is at it, another program failed or the version is unknown', () => {
    expect(compatRefusal(cliCompat({ version: '0.49.0' }, '0.49.0'))).toBeNull();
    const params = {
      command: 'cedarloom tasks --json',
      program: 'cedarloom',
      field: '$.0.jobs.0.agent',
      app: '0.49.0',
    };
    expect(classifyShapeRefusal(shape('0.49.0'), '0.49.0')).toEqual({
      code: 'command.shape',
      params: { ...params, version: '0.49.0' },
    });
    expect(classifyShapeRefusal(shape(null), '0.49.0')).toEqual({
      code: 'command.shape',
      params: { ...params, version: null },
    });
    expect(classifyShapeRefusal(shape('2.50.0', 'gh'), '0.49.0')).toEqual({
      code: 'command.shape',
      params: { ...params, command: 'gh search prs --json', program: 'gh', version: '2.50.0' },
    });
    const other: Refusal = { code: 'command.missing', params: { command: 'cedarloom' } };
    expect(classifyShapeRefusal(other, '0.49.0')).toEqual(other);
  });
});
