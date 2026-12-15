import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from './git-repo.mjs';

const script = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));

// A repository with one commit on a branch past main, a user config with the given reviewers and a fake codex on PATH, which echoes
// its arguments and its stdin; runs review.mts run main with a brief there.
function review(reviewers) {
  const repo = mkdtempSync(join(tmpdir(), 'review-run-repo-'));
  const git = initRepo(repo);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'README.md'), '# P\nchanged line\n');
  git('commit', '-qam', 'change');
  const home = mkdtempSync(join(tmpdir(), 'review-run-home-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models: { review: reviewers } }));
  const bin = mkdtempSync(join(tmpdir(), 'review-run-bin-'));
  // app-server fails, so the config takes the model name as it is.
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\n[ "$1" = app-server ] && exit 1\necho "codex $*"\ncat\n', { mode: 0o755 });
  const brief = join(home, 'brief.md');
  writeFileSync(brief, 'Review the README change.\n');
  return spawnSync(process.execPath, [script, 'run', 'main', brief], { cwd: repo, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: home, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}` } });
}

test('review run: a command and a Codex candidate review the brief and the diff, each with its exit code', () => {
  const { status, stdout, stderr } = review([{ command: 'echo from command; cat' }, [{ agent: 'codex', model: 'gpt-x', effort: 'high' }]]);
  assert.equal(status, 0, stderr);
  const blocks = stdout.split(/^== /m).slice(1);
  const command = blocks.find((b) => b.startsWith('command'));
  const codex = blocks.find((b) => b.startsWith('codex'));
  assert.match(command, /^command `echo from command; cat`: exit 0\nfrom command\nReview the README change\.\n\ndiff --git a\/README\.md b\/README\.md\n[\s\S]*\n\+changed line\n$/);
  assert.match(codex, /^codex gpt-x high: exit 0\ncodex exec [^\n]*-m gpt-x [^\n]*\nReview the README change\.\n\ndiff --git [\s\S]*\+changed line\n$/);
});

test('review run failure: a reviewer that exits non-zero fails the call, its errors printed', () => {
  const { status, stdout } = review([{ command: 'cat >/dev/null; echo quota gone >&2; exit 3' }, [{ agent: 'codex', model: 'gpt-x', effort: 'high' }]]);
  assert.equal(status, 1);
  assert.match(stdout, /^== command `cat >\/dev\/null; echo quota gone >&2; exit 3`: exit 3\n-- stderr\nquota gone\n/m);
  assert.match(stdout, /^== codex gpt-x high: exit 0$/m);
});
