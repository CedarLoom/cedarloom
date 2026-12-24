import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { checkResolvedConfig } from '../scripts/tsconfig-standard.mts';

await test('checkResolvedConfig accepts a strict tsconfig', () => {
  const failures = checkResolvedConfig('tsconfig.json', {
    compilerOptions: {
      strict: true,
      noUncheckedIndexedAccess: true,
      noImplicitOverride: true,
      noFallthroughCasesInSwitch: true,
    },
    include: ['lib/**/*.mts'],
  });
  assert.deepEqual(failures, []);
});

await test('checkResolvedConfig reports missing required flags and disabled strict sub-flags', () => {
  const failures = checkResolvedConfig('tsconfig.json', {
    compilerOptions: {
      strict: true,
      strictNullChecks: false,
      noImplicitOverride: true,
      noFallthroughCasesInSwitch: true,
    },
    include: ['lib/**/*.mts'],
  });
  assert.deepEqual(failures, [
    'tsconfig.json: noUncheckedIndexedAccess is not true',
    'tsconfig.json: strictNullChecks is false',
  ]);
});

await test('checkResolvedConfig skips solution files with references only', () => {
  const failures = checkResolvedConfig('tsconfig.json', {
    compilerOptions: {},
    references: [{ path: './tsconfig.app.json' }],
  });
  assert.deepEqual(failures, []);
});

await test('repository tsconfigs pass scripts/tsconfig-standard.mts', () => {
  const output = execFileSync(process.execPath, ['scripts/tsconfig-standard.mts'], { encoding: 'utf8' });
  assert.equal(output, '');
});
