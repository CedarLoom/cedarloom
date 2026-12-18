import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { restartPlan, type StartedAs } from './restart.ts';

const GLOBAL = join(sep, 'usr', 'lib', 'node_modules', '@cedarloom', 'app', 'bin', 'cedarloom-app.js');
const NPX = join(
  sep,
  'home',
  'u',
  '.npm',
  '_npx',
  '5f3c',
  'node_modules',
  '@cedarloom',
  'app',
  'bin',
  'cedarloom-app.js',
);
const NPM = join(sep, 'usr', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const started = (over: Partial<StartedAs>): StartedAs => ({
  execPath: 'node',
  bin: GLOBAL,
  argv: ['--port', '0'],
  npm: undefined,
  installed: '0.48.0',
  ...over,
});
const FLAGS = ['--port', '4100', '--no-open', '--resume'];

describe('restartPlan', () => {
  it('runs the same bin again when its install holds the new version now', () => {
    expect(restartPlan(started({ installed: '0.49.0', argv: ['--json'] }), '0.49.0', 4100)).toEqual({
      kind: 'restart',
      command: 'node',
      args: [GLOBAL, ...FLAGS, '--json'],
      probe: [GLOBAL, '--version'],
      step: 'npx @cedarloom/app@0.49.0',
    });
  });

  it('runs npm exec at the new version for an app npx started', () => {
    expect(restartPlan(started({ bin: NPX, npm: NPM }), '0.49.0', 4100)).toEqual({
      kind: 'restart',
      command: 'node',
      args: [NPM, 'exec', '--yes', '--package=@cedarloom/app@0.49.0', '--', 'cedarloom-app', ...FLAGS],
      probe: [NPM, 'exec', '--yes', '--package=@cedarloom/app@0.49.0', '--', 'cedarloom-app', '--version'],
      step: 'npx @cedarloom/app@0.49.0',
    });
  });

  it('names where the app runs from and the step for any other start', () => {
    expect(restartPlan(started({}), '0.49.0', 4100)).toEqual({
      kind: 'manual',
      from: GLOBAL,
      step: 'npx @cedarloom/app@0.49.0',
    });
  });

  it.each(['npm:evil@1.0.0', 'https://example.invalid/a.tgz', '0.49'])(
    'plans nothing for %s, no release version',
    (version) => {
      expect(restartPlan(started({ bin: NPX, npm: NPM }), version, 4100)).toBeNull();
    },
  );
});
