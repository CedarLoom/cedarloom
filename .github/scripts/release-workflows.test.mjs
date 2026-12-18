import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const workflow = (name) => readFileSync(new URL(`../workflows/${name}`, import.meta.url), 'utf8');
const release = workflow('release.yml');

// The `run: |` block of the step with this name (`- name:`, or `name:` after `- if:`), without its indentation.
function runBlock(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.trim().replace(/^- /, '') === `name: ${name}`);
  assert.ok(start >= 0, `step ${name}`);
  const run = lines.findIndex((l, i) => i > start && /^ +run: \|$/.test(l));
  const indent = lines[run + 1].match(/^ */)[0].length;
  const body = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() && line.match(/^ */)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

// GitHub keeps one pending run per concurrency group and cancels the older one: a push after the release merge
// must not cancel the job `release` of the merge commit.
test('release.yml has no workflow-wide concurrency group; the job release has one per commit', () => {
  assert.doesNotMatch(release, /^concurrency:/m);
  const job = release.slice(release.indexOf('\n  release:\n'));
  assert.match(job, /^ {4}concurrency:\n {6}group: \$\{\{ github\.workflow \}\}-release-\$\{\{ github\.sha \}\}\n/m);
  const rp = release.slice(release.indexOf('\n  release-please:\n'), release.indexOf('\n  release:\n'));
  assert.match(rp, /^ {4}concurrency:\n {6}group: \$\{\{ github\.workflow \}\}-release-please\n/m);
});

// gh pr edit removes the pending label before it fails on a missing one; the job then finds no release pull request.
test('release.yml creates the tagged label before it marks the release pull request', () => {
  const block = runBlock(release, 'Mark the release pull request as tagged');
  assert.match(block, /^gh label create 'autorelease: tagged' .*--force\ngh pr edit /m);
});

// Runs the step on a CHANGELOG.md and a brand package at 0.14.0. Stub: each gh call lands in calls/<n> as
// NUL-separated arguments; `gh release view` prints `view` and succeeds, or fails when `view` is null (no Release yet).
function createRelease(view) {
  const dir = mkdtempSync(join(tmpdir(), 'release-notes-'));
  try {
    writeFileSync(join(dir, 'CHANGELOG.md'), '# Changelog\n\n## [0.14.0](x) (2026-12-05)\n\n### Features\n\n* one\n\n## [0.13.0](x)\n\n* old\n');
    mkdirSync(join(dir, 'brand'));
    writeFileSync(join(dir, 'brand', 'package.json'), JSON.stringify({ name: '@cedarloom/design-tokens', version: '0.14.0', private: true, files: ['tokens.css'] }));
    writeFileSync(join(dir, 'brand', 'tokens.css'), ':root {}\n');
    mkdirSync(join(dir, 'calls'));
    mkdirSync(join(dir, 'tmp'));
    // The call number comes from the files written, since the step calls gh in a subshell too.
    const stubs = `gh() { n=$(($(ls calls | wc -l) + 1)); printf '%s\\0' "$@" > "calls/$n"; case "$1 $2" in 'release view') ${view === null ? 'return 1' : `echo ${view}`} ;; esac; }
`;
    const out = spawnSync('bash', ['-e', '-c', stubs + runBlock(release, 'Tag and create the GitHub Release')], { cwd: dir, env: { ...process.env, REPO: 'o/r', SHA: 'abc', VERSION: '0.14.0', RUNNER_TEMP: join(dir, 'tmp') }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stdout + out.stderr);
    const calls = readdirSync(join(dir, 'calls')).sort((a, b) => a - b).map((f) => readFileSync(join(dir, 'calls', f), 'utf8').split('\0').slice(0, -1));
    return JSON.parse(JSON.stringify(calls).replaceAll(JSON.stringify(join(dir, 'tmp')).slice(1, -1), '$TMP'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const view = ['release', 'view', 'v0.14.0', '--repo', 'o/r', '--json', 'isDraft', '--jq', '.isDraft'];

// An immutable Release takes no upload once published: the packed brand files go in with the create.
test('release.yml creates one Release on the tag v<version>, with the changelog section and the packed brand files', () => {
  assert.deepEqual(createRelease(null), [
    view,
    ['release', 'create', 'v0.14.0', '$TMP/cedarloom-design-tokens-0.14.0.tgz', '--repo', 'o/r', '--target', 'abc', '--notes', '\n### Features\n\n* one', '--latest'],
  ]);
});

test('release.yml finishes a draft Release that an earlier run left, and leaves a published one alone', () => {
  assert.deepEqual(createRelease('true'), [
    view,
    ['release', 'upload', 'v0.14.0', '$TMP/cedarloom-design-tokens-0.14.0.tgz', '--repo', 'o/r', '--clobber'],
    ['release', 'edit', 'v0.14.0', '--repo', 'o/r', '--draft=false', '--latest'],
  ]);
  assert.deepEqual(createRelease('false'), [view]);
});
