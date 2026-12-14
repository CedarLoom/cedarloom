import { expect, it } from 'vitest';
import { loosened } from './strict-tsconfig.ts';

const standard = {
  strict: true,
  noUncheckedIndexedAccess: true,
  noImplicitOverride: true,
  noFallthroughCasesInSwitch: true,
};

it('strict standard: names each missing extra check and each strict sub-flag turned off, and passes a solution file', () => {
  expect(loosened({ compilerOptions: standard })).toEqual([]);
  expect(loosened({ compilerOptions: { strict: true, noImplicitOverride: false } })).toEqual([
    'noUncheckedIndexedAccess',
    'noImplicitOverride',
    'noFallthroughCasesInSwitch',
  ]);
  expect(loosened({ compilerOptions: { ...standard, strictNullChecks: false } })).toEqual(['strictNullChecks']);
  // A solution file as tsc --showConfig prints it, without its empty files list.
  expect(loosened({ compilerOptions: {}, references: [{ path: './packages/ui' }] })).toEqual([]);
});
