import { describe, expect, it } from 'vitest';
import {
  CLI_COMPAT,
  classifyShapeRefusal,
  cliCompat,
  compatRefusal,
  extractCliVersion,
  nextAppVersion,
} from './cli-compat.ts';
import type { Refusal } from './finding.ts';

const shape = (version: string, program = 'cedarloom'): Refusal => ({
  code: 'command.shape',
  params: {
    command: program === 'cedarloom' ? 'cedarloom tasks --json' : 'gh search prs --json',
    program,
    field: '$.0.jobs.0.agent',
    version,
  },
});

describe('cli compat range', () => {
  it('declares one range and checks lower, upper, patch and prerelease bounds against it', () => {
    expect(CLI_COMPAT).toEqual({ min: '0.41.0', below: '0.42.0', range: '>=0.41.0 <0.42.0' });
    expect(cliCompat('0.40.9', '0.12.0').status).toBe('cli-too-old');
    expect(cliCompat('0.41.0-rc.1', '0.12.0').status).toBe('cli-too-old');
    expect(cliCompat('0.41.0', '0.12.0').status).toBe('ok');
    expect(cliCompat('0.41.5', '0.12.0').status).toBe('ok');
    expect(cliCompat('0.42.0-rc.1', '0.12.0').status).toBe('ok');
    expect(cliCompat('0.42.0', '0.12.0').status).toBe('app-too-old');
    expect(cliCompat('1.0.0', '0.12.0').status).toBe('app-too-old');
    expect(cliCompat(null, '0.12.0').status).toBe('missing');
    expect(cliCompat('not-a-version', '0.12.0').status).toBe('unknown');
  });

  it('extracts the first semantic version from command output and computes the next app minor', () => {
    expect(extractCliVersion('0.41.0\n')).toBe('0.41.0');
    expect(extractCliVersion('v0.41.0\n')).toBe('0.41.0');
    expect(extractCliVersion('cedarloom v0.41.2-rc.1 (abc)\n')).toBe('0.41.2-rc.1');
    expect(extractCliVersion('0.41.0+build.1\n')).toBe('0.41.0');
    expect(extractCliVersion('1.2.3.4\n')).toBeNull();
    expect(extractCliVersion('unknown\n')).toBeNull();
    expect(nextAppVersion('0.11.0')).toBe('0.12.0');
    expect(nextAppVersion('0.12.0')).toBe('0.13.0');
    expect(nextAppVersion('bad')).toBeNull();
  });
});

describe('cli compat cli too old', () => {
  it('replaces a parse mismatch from an older CLI with cli.too-old and the needed CLI version, omitting the raw JSON path', () => {
    const compat = cliCompat('0.40.0', '0.12.0');
    expect(compat).toEqual({
      status: 'cli-too-old',
      installed: '0.40.0',
      required: '>=0.41.0 <0.42.0',
      minCli: '0.41.0',
      app: '0.12.0',
      neededApp: null,
    });
    const refusal = classifyShapeRefusal(shape('0.40.0'), '0.12.0');
    expect(refusal).toEqual({
      code: 'cli.too-old',
      params: { installed: '0.40.0', required: '0.41.0', range: '>=0.41.0 <0.42.0', app: '0.12.0' },
    });
    expect(compatRefusal(compat)).toEqual(refusal);
  });
});

describe('cli compat app too old', () => {
  it('replaces a parse mismatch from a newer CLI with app.too-old and the needed app version, omitting the raw JSON path', () => {
    const compat = cliCompat('0.42.0', '0.12.0');
    expect(compat).toEqual({
      status: 'app-too-old',
      installed: '0.42.0',
      required: '>=0.41.0 <0.42.0',
      minCli: '0.41.0',
      app: '0.12.0',
      neededApp: '0.13.0',
    });
    const refusal = classifyShapeRefusal(shape('0.42.0'), '0.12.0');
    expect(refusal).toEqual({
      code: 'app.too-old',
      params: { installed: '0.42.0', range: '>=0.41.0 <0.42.0', app: '0.12.0', neededApp: '0.13.0' },
    });
    expect(compatRefusal(compat)).toEqual(refusal);
  });
});

describe('cli compat in range', () => {
  it('keeps command.shape with both versions when the installed CLI is in range or another program failed', () => {
    expect(compatRefusal(cliCompat('0.41.0', '0.12.0'))).toBeNull();
    expect(classifyShapeRefusal(shape('0.41.0'), '0.12.0')).toEqual({
      code: 'command.shape',
      params: {
        command: 'cedarloom tasks --json',
        program: 'cedarloom',
        field: '$.0.jobs.0.agent',
        version: '0.41.0',
        app: '0.12.0',
      },
    });
    expect(classifyShapeRefusal(shape('2.50.0', 'gh'), '0.12.0')).toEqual({
      code: 'command.shape',
      params: {
        command: 'gh search prs --json',
        program: 'gh',
        field: '$.0.jobs.0.agent',
        version: '2.50.0',
        app: '0.12.0',
      },
    });
    const other: Refusal = { code: 'command.missing', params: { command: 'cedarloom' } };
    expect(classifyShapeRefusal(other, '0.12.0')).toEqual(other);
    expect(classifyShapeRefusal(shape('not-a-version'), '0.12.0')).toEqual({
      code: 'command.shape',
      params: {
        command: 'cedarloom tasks --json',
        program: 'cedarloom',
        field: '$.0.jobs.0.agent',
        version: null,
        app: '0.12.0',
      },
    });
  });
});
