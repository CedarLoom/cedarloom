import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AREAS, decide } from './changes.mjs';

const none = { plugin: false, app: false, cli: false, contract: false, srt: false, devcontainer: false, image: false, site: false };
const all = { plugin: true, app: true, cli: true, contract: true, srt: true, devcontainer: true, image: true, site: true };

test('changes: a pull request runs the jobs its files reach', () => {
  assert.deepEqual(decide('pull_request', ['CONTRIBUTING.md', '.github/dependabot.yml']), none);
  assert.deepEqual(decide('pull_request', ['README.md', 'docs/development.md']), { ...none, site: true });
  assert.deepEqual(decide('push', ['site/docusaurus.config.ts']), { ...none, site: true });
  assert.deepEqual(decide('pull_request', ['cli/src/main.mts']), { ...none, cli: true, contract: true });
  // The plugin tests read both.
  assert.deepEqual(decide('pull_request', ['cli/contract/export.schema.json']), { ...none, plugin: true, app: true, cli: true, contract: true, site: true });
  assert.deepEqual(decide('pull_request', ['docs/cli/export.md']), { ...none, plugin: true, site: true });
  assert.deepEqual(decide('pull_request', ['app/packages/ui/src/main.tsx']), { ...none, app: true });
  // srt.mts is imported by the live srt tests and built by the engine tests; cli runs for every plugin change.
  assert.deepEqual(decide('pull_request', ['packages/providers/src/sandbox/srt.mts']), { ...all, app: false, image: false, site: false });
  assert.deepEqual(decide('pull_request', ['packages/config/src/cedarloom.schema.json']), { ...none, plugin: true, cli: true, contract: true, srt: true, site: true, app: true });
  // The config schema the app's tests print reads this list.
  assert.equal(decide('pull_request', ['packages/contracts/src/notify.mts']).app, true);
  // The app imports the package's agents.mts, and codex.mts through the config package's file reader.
  assert.deepEqual(decide('pull_request', ['packages/hosts/src/codex.mts']), { ...none, plugin: true, app: true, cli: true, contract: true, devcontainer: true, srt: true, site: true });
  assert.deepEqual(decide('pull_request', ['plugins/cedarloom/skills/workflow/SKILL.md']), { ...none, plugin: true, cli: true, contract: true, site: true });
  // The Claude Code that the live srt tests start loads the plugin by its manifest and hooks.
  for (const file of ['.claude-plugin/plugin.json', 'hooks/claude-code.json']) assert.equal(decide('merge_group', [`plugins/cedarloom/${file}`]).srt, true, file);
  assert.deepEqual(decide('pull_request', ['ci/srt/pnpm-lock.yaml']), { ...none, srt: true });
  // The dev container's own files build its image, without the engine tests.
  for (const file of ['.devcontainer/Dockerfile', '.dockerignore']) assert.deepEqual(decide('pull_request', [file]), { ...none, image: true }, file);
  assert.equal(decide('pull_request', ['ci/tools/package-lock.json']).image, true);
  assert.deepEqual(decide('pull_request', ['.github/workflows/ci.yml']), all);
  assert.deepEqual(decide('pull_request', ['.github/actions/setup/action.yml']), all);
});

test('changes: a change to a reader of a --json document alone reaches the contract test', () => {
  assert.deepEqual(decide('pull_request', ['app/packages/core/src/contract/guard-list.ts']), { ...none, app: true, contract: true });
  for (const file of ['.github/scripts/check.mjs', 'ci/tools/package-lock.json', '.github/actions/setup/action.yml']) assert.equal(decide('pull_request', [file]).contract, true, file);
  for (const file of ['app/packages/ui/src/main.tsx', 'docs/development.md']) assert.equal(decide('pull_request', [file]).contract, false, file);
  const reached = (file) => AREAS.contract.some((prefix) => file.startsWith(prefix));
  // measures.ts holds readers, which contract/measures.ts lists.
  for (const file of ['app/packages/core/src/measures.ts', 'app/packages/core/src/contract/guard-list.ts', 'app/packages/use-cases/src/watcher-control.ts']) assert.equal(reached(file), true, file);
  assert.equal(reached('app/packages/ui/src/main.tsx'), false);
});

test('changes: the merge queue always runs cli and the other jobs its files reach, the weekly run every job', () => {
  assert.deepEqual(decide('merge_group', ['CONTRIBUTING.md']), { ...none, cli: true });
  assert.deepEqual(decide('merge_group', ['packages/providers/src/sandbox/srt.mts']), { ...none, plugin: true, cli: true, contract: true, srt: true, devcontainer: true });
  assert.deepEqual(decide('merge_group', ['.github/workflows/ci.yml']), all);
  assert.deepEqual(decide('schedule', []), all);
});
