import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BadInput, numberFromUrl, parseBlockerRef, parseIssueFile, parseRef, runIssue } from '../providers/issues/issue.mts';

test('issue cli: parseRef and parseBlockerRef accept all provider reference shapes and refuse invalid refs', () => {
  assert.deepEqual(parseRef('acme/site#42'), { repo: 'acme/site', number: 42, keyForm: false });
  assert.deepEqual(parseRef('group/sub/project#7'), { repo: 'group/sub/project', number: 7, keyForm: false });
  assert.deepEqual(parseRef('org/proj/repo#99'), { repo: 'org/proj/repo', number: 99, keyForm: false });
  assert.deepEqual(parseRef('ENG-15'), { repo: 'ENG', number: 15, keyForm: true });
  assert.deepEqual(parseRef('PROJ_1-3'), { repo: 'PROJ_1', number: 3, keyForm: true });
  assert.deepEqual(parseBlockerRef('10', 'ENG', true), { repo: 'ENG', number: 10, keyForm: true });
  assert.deepEqual(parseBlockerRef('other/repo#8', 'acme/site', false), { repo: 'other/repo', number: 8, keyForm: false });
  for (const bad of ['', 'acme/site', 'acme/site#0', 'acme/site#-1', '../evil#1', 'acme/site.git#5', '123-4', 'a/b/..#2']) {
    assert.throws(() => parseRef(bad), BadInput, bad);
  }
});

test('issue cli: numberFromUrl extracts issue numbers across all 7 provider URL formats', () => {
  assert.equal(numberFromUrl('https://github.com/acme/site/issues/43', 'acme/site'), 43);
  assert.equal(numberFromUrl('https://gitlab.com/group/sub/project/-/issues/44', 'group/sub/project'), 44);
  assert.equal(numberFromUrl('https://git.example/acme/site/issues/45', 'acme/site'), 45);
  assert.equal(numberFromUrl('https://dev.azure.com/org/proj/_workitems/edit/46', 'org/proj/repo'), 46);
  assert.equal(numberFromUrl('https://acme.atlassian.net/browse/PROJ-47', 'PROJ'), 47);
  assert.equal(numberFromUrl('https://linear.app/acme/issue/ENG-48/fix-auth-timeout', 'ENG'), 48);
  assert.equal(numberFromUrl('not-a-url', 'acme/site'), null);
});

test('issue cli: runIssue validates inputs before calling provider and refuses owner labels and self-blocks', () => {
  const calls = [];
  const provider = () => ({
    name: 'linear',
    issues: {
      view: (repo, n) => { calls.push(['view', repo, n]); return { state: 'OPEN', stateReason: null, title: 'T', body: 'B', labels: [{ name: 'bug' }], milestone: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }; },
      comments: (repo, n) => { calls.push(['comments', repo, n]); return []; },
      blockers: (repo, n) => { calls.push(['blockers', repo, n]); return [{ repo: 'ENG', number: 2, state: 'OPEN' }]; },
      edit: (...args) => { calls.push(['edit', ...args]); },
      create: (repo, title, labels, body) => { calls.push(['create', repo, title, labels, body]); return `https://linear.app/acme/issue/${repo}-${100 + calls.length}/slug`; },
      id: (repo, n) => { calls.push(['id', repo, n]); return `uuid-${repo}-${n}`; },
      addBlocker: (...args) => { calls.push(['addBlocker', ...args]); },
      removeBlocker: (...args) => { calls.push(['removeBlocker', ...args]); },
    },
  });

  const dir = mkdtempSync(join(tmpdir(), 'issue-cli-'));
  try {
    assert.throws(() => runIssue(['edit', 'ENG-5', '--add-label', 'cl:removal-ok'], { provider }), BadInput);
    assert.throws(() => runIssue(['edit', 'ENG-5', '--add-label', 'cl:plan-accepted'], { provider }), BadInput);
    assert.throws(() => runIssue(['edit', 'ENG-5', '--add-label', 'cl:uncapped'], { provider }), BadInput);
    assert.throws(() => runIssue(['edit', 'ENG-5', '--body', 'a', '--body-file', 'b'], { provider }), BadInput);
    assert.throws(() => runIssue(['edit', 'ENG-5'], { provider }), BadInput);
    assert.throws(() => runIssue(['block', 'ENG-5', 'ENG-5'], { provider }), BadInput);
    assert.throws(() => runIssue(['block', 'ENG-5', '5'], { provider }), BadInput);

    const good = join(dir, 'part1.md');
    const bad = join(dir, 'part2.md');
    writeFileSync(good, '# First split\n\nBody one\n');
    writeFileSync(bad, '\n\nNo title here\n');
    assert.throws(() => runIssue(['split', 'ENG-5', good, bad], { provider }), BadInput);
    assert.equal(calls.length, 0);

    assert.deepEqual(parseIssueFile('# Title\r\n\r\nLine 1\r\n', 'x.md'), { title: 'Title', body: 'Line 1' });

    const out = [];
    assert.equal(runIssue(['view', 'ENG-5', '--json'], { provider, print: (line) => out.push(line) }), 0);
    const viewed = JSON.parse(out[0]);
    assert.equal(viewed.provider, 'linear');
    assert.equal(viewed.ref, 'ENG-5');
    assert.deepEqual(viewed.labels, ['bug']);
    assert.deepEqual(viewed.blockers, [{ repo: 'ENG', number: 2, state: 'OPEN' }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
