import { describe, expect, it } from 'vitest';
import { opener } from './opener.ts';

describe('opener', () => {
  it('keeps a Windows path out of the command line, whose characters cmd would read', () => {
    const path = 'C:\\Users\\Ann Lee\\rules\\%TEMP% & ^!PATH!.md';
    expect(opener('win32', 'C:\\Windows', path)).toEqual({
      command: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/v:on', '/c', 'start', '""', '"!CEDARLOOM_OPEN!"'],
      env: { CEDARLOOM_OPEN: path },
    });
  });
});
