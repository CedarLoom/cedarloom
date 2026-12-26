import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AREAS, decide } from './changes.mjs';

const none = { plugin: false, app: false, cli: false, srt: false, devcontainer: false, macos: false, site: false };
const all = { plugin: true, app: true, cli: true, srt: true, devcontainer: true, macos: true, site: true };

test('changes: a pull request runs the jobs its files reach', () => {
  assert.deepEqual(decide('pull_request', ['CONTRIBUTING.md', '.github/dependabot.yml']), none);
  assert.deepEqual(decide('pull_request', ['README.md', 'docs/development.md']), { ...none, site: true });
  assert.deepEqual(decide('push', ['site/docusaurus.config.ts']), { ...none, site: true });
  assert.deepEqual(decide('pull_request', ['cli/src/main.mts']), { ...none, cli: true });
  assert.deepEqual(decide('pull_request', ['app/packages/ui/src/main.tsx']), { ...none, app: true });
  // srt.mts is imported by the live srt tests and built by the engine tests; cli runs for every plugin change.
  assert.deepEqual(decide('pull_request', ['packages/providers/src/sandbox/srt.mts']), { ...all, app: false, macos: false, site: false });
  assert.deepEqual(decide('pull_request', ['packages/config/src/cedarloom.schema.json']), { ...none, plugin: true, cli: true, site: true });
  // The app imports the package's agents.mts, and codex.mts through the config package's file reader.
  assert.deepEqual(decide('pull_request', ['packages/hosts/src/codex.mts']), { ...none, plugin: true, app: true, cli: true, devcontainer: true, srt: true, site: true });
  assert.deepEqual(decide('pull_request', ['plugins/cedarloom/skills/workflow/SKILL.md']), { ...none, plugin: true, cli: true, site: true });
  assert.deepEqual(decide('pull_request', ['packages/watcher/test/watcher-merge.test.mts']), { ...none, plugin: true, cli: true, macos: true });
  assert.deepEqual(decide('pull_request', ['ci/srt/pnpm-lock.yaml']), { ...none, srt: true });
  assert.deepEqual(decide('pull_request', ['.github/workflows/ci.yml']), all);
  assert.deepEqual(decide('pull_request', ['.github/actions/setup/action.yml']), all);
});

test('changes: a change to a reader of a --json document alone reaches the contract test', () => {
  const reached = (file) => AREAS.contract.some((prefix) => file.startsWith(prefix));
  // measures.ts holds readers, which contract/measures.ts lists.
  for (const file of ['app/packages/core/src/measures.ts', 'app/packages/core/src/contract/guard-list.ts', 'app/packages/use-cases/src/watcher-control.ts']) assert.equal(reached(file), true, file);
  assert.equal(reached('app/packages/ui/src/main.tsx'), false);
});

test('changes: the merge queue always runs cli and srt and never macos, the weekly run every job but macos', () => {
  assert.deepEqual(decide('merge_group', ['CONTRIBUTING.md']), { ...none, cli: true, srt: true });
  assert.deepEqual(decide('merge_group', ['.github/workflows/ci.yml']), { ...all, macos: false });
  assert.deepEqual(decide('schedule', []), { ...all, macos: false });
});
