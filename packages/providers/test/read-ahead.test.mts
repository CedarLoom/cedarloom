import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// gh logs the start and end of each call; o/limited-* meets a rate limit and o/broken a server error.
const root = mkdtempSync(join(tmpdir(), 'read-ahead-'));
const log = join(root, 'gh.log');
writeFileSync(join(root, 'gh'), `#!/bin/sh
echo "> $*" >> '${log}'
sleep 0.2
echo "< $*" >> '${log}'
case "$*" in
  *o/limited*) echo 'gh: You have exceeded a secondary rate limit (HTTP 403)' >&2; exit 1 ;;
  *o/broken*) echo 'gh: Bad Gateway (HTTP 502)' >&2; exit 1 ;;
esac
echo "answer of $*"
`, { mode: 0o755 });
process.env['PATH'] = `${root}:${process.env['PATH']}`;
const { budget, onRateLimit } = await import('@cedarloom/providers/registry');

const ran = () => readFileSync(log, 'utf8').split('\n').filter(Boolean);
const list = (repo: string, label = 'x') => ['issue', 'list', '-R', repo, '--label', label];
const ask = (repo: string, ...labels: string[]) => ({ repo, reads: () => { for (const l of labels) try { budget(list(repo, l)); } catch { /* not read yet */ } } });

test('reads ahead: four repositories at once, one call each; an answer serves one call, a failed read its own repository alone', () => {
  writeFileSync(log, '');
  const repos = ['o/a', 'o/b', 'o/broken', 'o/d', 'o/e', 'o/f'];
  assert.deepEqual([...budget.ahead.read(repos.map((r) => ask(r, 'x', 'y')))], []);
  const open: string[] = [];
  let most = 0;
  for (const line of ran()) {
    const repo = line.split(' ')[4]!;
    if (line.startsWith('<')) { open.splice(open.indexOf(repo), 1); continue; }
    assert.ok(!open.includes(repo), `two calls of ${repo} at once`);
    most = Math.max(most, open.push(repo));
  }
  assert.equal(most, 4);
  writeFileSync(log, '');
  assert.equal(budget(list('o/a')), 'answer of issue list -R o/a --label x\n');
  assert.throws(() => budget(list('o/broken')), (e: Error & { status?: number; stderr?: string }) => e.status === 1 && e.stderr === 'gh: Bad Gateway (HTTP 502)\n');
  assert.deepEqual(ran(), []);
  budget(list('o/a'));
  assert.equal(ran().length, 2);
});

test('reads ahead: a call several repositories share goes out once, and each goes on with its answer', () => {
  writeFileSync(log, '');
  const got: string[] = [];
  budget.ahead.read(['o/a', 'o/b', 'o/d', 'o/e'].map((repo) => ({ repo, reads: () => { budget(list('o/shared')); got.push(budget(list(repo))); } })));
  assert.deepEqual(ran().filter((line) => line.startsWith('>') && line.includes('o/shared')), ['> issue list -R o/shared --label x']);
  assert.deepEqual(got.sort(), ['o/a', 'o/b', 'o/d', 'o/e'].map((repo) => `answer of issue list -R ${repo} --label x\n`));
  budget.ahead.clear();
});

test('reads ahead: a write drops the answers of the repository it names, and none is left after clear', () => {
  budget.ahead.read([ask('o/a', 'x'), ask('o/b', 'x', 'y')]);
  budget(['issue', 'close', '1', '-R', 'o/a']);
  writeFileSync(log, '');
  budget(list('o/b'));
  assert.deepEqual(ran(), []);
  budget(list('o/a'));
  assert.equal(ran().length, 2);
  budget.ahead.clear();
  budget(list('o/b', 'y'));
  assert.equal(ran().length, 4);
});

// Last: its rate limit pauses the budget of this process.
test('reads ahead: a rate limit lets no further call out, counts once for the calls beside it, and holds the answers too', () => {
  const lines: string[] = [];
  onRateLimit((line) => lines.push(line));
  writeFileSync(log, '');
  budget.ahead.read([ask('o/a', 'x', 'y'), ask('o/limited-1', 'x', 'y'), ask('o/limited-2', 'x', 'y'), ask('o/limited-3', 'x', 'y'), ask('o/e', 'x')]);
  assert.ok(ran().filter((l) => l.startsWith('>')).length <= 6, ran().join('\n'));
  assert.equal(lines.length, 1);
  assert.throws(() => budget(list('o/a')), /GitHub calls paused until \S+ after a rate limit$/);
});
