import { describe, expect, it } from 'vitest';
import { classifyShapeRefusal, cliCompat, compatRefusal, extractCliVersion } from './cli-compat.ts';
import type { Refusal } from './finding.ts';

const shape = (version: string | null, contract?: string | null, program = 'cedarloom'): Refusal => ({
  code: 'command.shape',
  params: {
    command: program === 'cedarloom' ? 'cedarloom tasks --json' : 'gh search prs --json',
    program,
    field: '$.0.jobs.0.agent',
    version,
    ...(contract === undefined ? {} : { contract }),
  },
});

describe('cli compat contract', () => {
  it('accepts the contract major the app reads at its minor or later, and names a command without a contract too old', () => {
    expect(cliCompat({ version: '0.47.0', contract: { major: 1, minor: 1 } }, '0.12.0').status).toBe('cli-too-old');
    expect(cliCompat({ version: '0.47.0', contract: { major: 1, minor: 0 } }, '0.12.0').status).toBe('cli-too-old');
    expect(cliCompat({ version: '0.47.0', contract: { major: 0, minor: 9 } }, '0.12.0').status).toBe('cli-too-old');
    expect(cliCompat({ version: '0.46.0' }, '0.12.0').status).toBe('cli-too-old');
    expect(cliCompat({ version: '0.47.0', contract: { major: 1, minor: 2 } }, '0.12.0').status).toBe('ok');
    expect(cliCompat({ version: '0.52.0', contract: { major: 1, minor: 7 } }, '0.12.0').status).toBe('ok');
    expect(cliCompat({ version: '1.0.0', contract: { major: 2, minor: 0 } }, '0.12.0').status).toBe('app-too-old');
    expect(cliCompat('missing', '0.12.0').status).toBe('missing');
    expect(cliCompat('unknown', '0.12.0').status).toBe('unknown');
  });

  it('extracts the first semantic version from command output', () => {
    expect(extractCliVersion('2.41.0\n')).toBe('2.41.0');
    expect(extractCliVersion('gh version 2.41.2-rc.1 (abc)\n')).toBe('2.41.2-rc.1');
    expect(extractCliVersion('2.41.0+build.1\n')).toBe('2.41.0');
    expect(extractCliVersion('1.2.3.4\n')).toBeNull();
    expect(extractCliVersion('unknown\n')).toBeNull();
  });
});

describe('cli compat contract too old', () => {
  it('replaces a parse mismatch from a command of an older contract, or none, with cli.too-old, omitting the raw JSON path', () => {
    const compat = cliCompat({ version: '0.47.0', contract: { major: 1, minor: 0 } }, '0.12.0');
    expect(compat).toEqual({
      status: 'cli-too-old',
      version: '0.47.0',
      contract: '1.0',
      required: '1.2',
      app: '0.12.0',
    });
    const refusal = classifyShapeRefusal(shape('0.47.0', '1.0'), '0.12.0');
    expect(refusal).toEqual({
      code: 'cli.too-old',
      params: { version: '0.47.0', contract: '1.0', required: '1.2', app: '0.12.0' },
    });
    expect(compatRefusal(compat)).toEqual(refusal);
    expect(classifyShapeRefusal(shape('0.46.0', null), '0.12.0')).toEqual({
      code: 'cli.too-old',
      params: { version: '0.46.0', contract: null, required: '1.2', app: '0.12.0' },
    });
  });
});

describe('cli compat contract app too old', () => {
  it('replaces a parse mismatch from a command of a newer contract major with app.too-old, omitting the raw JSON path', () => {
    const compat = cliCompat({ version: '1.0.0', contract: { major: 2, minor: 0 } }, '0.12.0');
    expect(compat).toEqual({
      status: 'app-too-old',
      version: '1.0.0',
      contract: '2.0',
      required: '1.2',
      app: '0.12.0',
    });
    const refusal = classifyShapeRefusal(shape('1.0.0', '2.0'), '0.12.0');
    expect(refusal).toEqual({
      code: 'app.too-old',
      params: { version: '1.0.0', contract: '2.0', required: '1.2', app: '0.12.0' },
    });
    expect(compatRefusal(compat)).toEqual(refusal);
  });
});

describe('cli compat contract fits', () => {
  it('keeps command.shape with the version when the contract fits, another program failed or the contract is unknown', () => {
    expect(compatRefusal(cliCompat({ version: '0.47.0', contract: { major: 1, minor: 2 } }, '0.12.0'))).toBeNull();
    const params = {
      command: 'cedarloom tasks --json',
      program: 'cedarloom',
      field: '$.0.jobs.0.agent',
      app: '0.12.0',
    };
    expect(classifyShapeRefusal(shape('0.47.0', '1.2'), '0.12.0')).toEqual({
      code: 'command.shape',
      params: { ...params, version: '0.47.0' },
    });
    expect(classifyShapeRefusal(shape(null), '0.12.0')).toEqual({
      code: 'command.shape',
      params: { ...params, version: null },
    });
    expect(classifyShapeRefusal(shape('2.50.0', undefined, 'gh'), '0.12.0')).toEqual({
      code: 'command.shape',
      params: { ...params, command: 'gh search prs --json', program: 'gh', version: '2.50.0' },
    });
    const other: Refusal = { code: 'command.missing', params: { command: 'cedarloom' } };
    expect(classifyShapeRefusal(other, '0.12.0')).toEqual(other);
  });
});
