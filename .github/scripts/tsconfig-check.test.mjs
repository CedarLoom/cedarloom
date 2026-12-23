import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tsconfigErrors } from './tsconfig-check.mjs';
import { testFolder } from '../../packages/shared/test/temp.mts';

test('tsconfig check: strict and the three flags over the extends chain, each strict flag set where a package base could turn it off', () => {
  const root = testFolder('tsconfig-');
  mkdirSync(join(root, 'cli'));
  const write = (name, text) => { writeFileSync(join(root, name), text); return join(root, name); };
  const flags = '"noUncheckedIndexedAccess": true, "noImplicitOverride": true, "noFallthroughCasesInSwitch": true';
  assert.deepEqual(tsconfigErrors(write('tsconfig.json', `{\n  // the base\n  "compilerOptions": { "strict": true, ${flags}, },\n}\n`), root), []);
  assert.deepEqual(tsconfigErrors(write('cli/tsconfig.json', '{ "extends": "../tsconfig.json", "compilerOptions": { "noImplicitOverride": false, "strictNullChecks": false } }'), root), [
    'cli/tsconfig.json: strictNullChecks turns a strict check off',
    'cli/tsconfig.json: noImplicitOverride must be true',
  ]);
  assert.equal(tsconfigErrors(write('site.json', `{ "extends": "@scope/base", "compilerOptions": { "strict": true, ${flags} } }`), root)[0], 'site.json: set noImplicitAny to true, as @scope/base may turn it off');
  // A solution compiles nothing: the configs it references must pass. One with an include compiles files and is checked itself.
  assert.deepEqual(tsconfigErrors(write('solution.json', '{ "files": [], "references": [{ "path": "./cli" }, { "path": "./tsconfig.json" }] }'), root), [
    'cli/tsconfig.json: strictNullChecks turns a strict check off',
    'cli/tsconfig.json: noImplicitOverride must be true',
  ]);
  assert.equal(tsconfigErrors(write('included.json', '{ "files": [], "include": ["src"], "references": [] }'), root)[0], 'included.json: strict must be true');
  // A package after a base outranks it: what the base set counts no more.
  assert.equal(tsconfigErrors(write('late.json', '{ "extends": ["./tsconfig.json", "@scope/base"] }'), root)[0], 'late.json: strict must be true');
});
