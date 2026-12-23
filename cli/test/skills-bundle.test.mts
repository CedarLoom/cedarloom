// The command that installs the skills bundle in Copilot CLI, as a person runs it in a repository.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SKILLS } from '../src/skills-bundle.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

test('the Copilot skills install runs in the home folder, whatever folder it is pasted in', () => {
  const home = realpathSync(testFolder('skills-bundle-')), repository = join(home, 'repository');
  mkdirSync(repository);
  writeFileSync(join(home, 'copilot'), '#!/bin/sh\necho "$(pwd -P) $*" >> "$HOME/calls"\n');
  chmodSync(join(home, 'copilot'), 0o755);
  const command = SKILLS.copilot.install({ repo: 'o/r', bundle: 'b', marketplace: 'm', version: '1.0.0' } as Parameters<typeof SKILLS.copilot.install>[0]);
  const after = execFileSync('/bin/sh', ['-c', `${command}\npwd -P`], { cwd: repository, env: { ...process.env, HOME: home, PATH: `${home}:${process.env['PATH']}` }, encoding: 'utf8' });
  assert.match(readFileSync(join(home, 'calls'), 'utf8'), new RegExp(`^${home} plugin marketplace add o/r#\\S+\\n${home} plugin install b@m\\n$`));
  assert.equal(after.trim(), repository);
});
