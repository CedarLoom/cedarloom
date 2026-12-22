import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { handedOver, inFull, pruneRecords, publish, recorded } from '../watcher/review-record.mts';

const HEAD = 'a'.repeat(40);
const finding = (over = {}) => ({ id: 'opus-1', severity: 'Blocking', file: 'src/a.ts', line: 3, security: false, text: 'Evidence one.', ...over });
// A worktree that holds src/a.ts and src/login.ts, with result as its worker's result file.
function worktree(result) {
  const root = mkdtempSync(join(tmpdir(), 'review-record-'));
  for (const dir of ['src', '.cedarloom']) mkdirSync(join(root, dir));
  for (const file of ['src/a.ts', 'src/login.ts']) writeFileSync(join(root, file), '');
  if (result !== undefined) writeFileSync(join(root, '.cedarloom', 'result.json'), JSON.stringify(result));
  return root;
}
const review = (over = {}) => ({ job: 'j1', repo: 'O/r', pr: 7, head: HEAD, worktree: worktree(), ...over });
const recordFile = (repo, pr) => join(process.env.XDG_STATE_HOME, 'cedarloom', 'watcher', 'reviews', repo, `${pr}-${HEAD}.md`);
const comment = (body) => ({ kind: 'comment', author: 'me', association: 'OWNER', body: `${body}\n\n<!-- cedarloom: agent -->`, at: '2026-12-01T10:00:00Z' });
const publishAs = (d, findings, summary, sensitive = () => []) => {
  let body = '';
  publish(d, findings, summary, sensitive, (text) => { body = text; });
  return body;
};

test('review record: a summary leaves out the details of a security finding, of one on a sensitive path and of one on a path the worktree lacks, and posts the others in full', () => {
  const body = publishAs(review(), [
    finding(),
    finding({ id: 'opus-2', severity: 'Important', security: true, text: 'Evidence two.' }),
    finding({ id: 'opus-3', file: 'src/login.ts', text: 'Evidence three.' }),
    finding({ id: 'opus-4', file: 'src/a.ts skips the login', text: 'Evidence four.' }),
  ], true, (files) => files.filter((f) => f === 'src/login.ts'));
  assert.equal(body, `CedarLoom review findings at ${HEAD}:

**opus-1** Blocking, \`src/a.ts:3\`

Evidence one.

**opus-2** Important, \`src/a.ts\`

Its details are in the local review record.

**opus-3** Blocking, \`src/login.ts\`

Its details are in the local review record.

**opus-4** Blocking, its file is named there

Its details are in the local review record.

The details of security findings are not posted here. They are kept on the machine that runs the watcher, where the owner reads them in \`watcher/reviews/o%2Fr/7-${HEAD}.md\` of the CedarLoom state folder (\`$CEDARLOOM_STATE_DIR\`, by default \`~/.local/state/cedarloom\`).`);
});

test('review record: a worker gets a summary comment in full from the record of its repository, pull request and head, and the comment itself without one', () => {
  const posted = comment(publishAs(review({ pr: 8 }), [finding({ security: true })], true));
  const [full] = inFull('o/R', 8, [posted]);
  assert.equal(full.body, `CedarLoom review findings at ${HEAD}:\n\n**opus-1** Blocking, \`src/a.ts:3\`\n\nEvidence one.`);
  assert.deepEqual(inFull('o/r', 9, [posted]), [posted]);
  assert.deepEqual(inFull('o/other', 8, [posted]), [posted]);
});

test('review record: a job\'s findings are posted once, and a failed post leaves no record, so the next poll posts them', () => {
  const d = review({ pr: 10 });
  assert.throws(() => publish(d, [finding()], true, () => [], () => { throw new Error('gh failed'); }), /gh failed/);
  assert.equal(recorded(d), false);
  publishAs(d, [finding()], true);
  assert.equal(recorded(d), true);
  assert.equal(recorded({ ...d, job: 'j2' }), false);
});

test('review record: a malformed finding is refused whole, and one without a security answer counts as a security one', () => {
  assert.deepEqual(handedOver(worktree()), []);
  assert.deepEqual(handedOver(worktree({ summary: 'pass' })), []);
  const { security, ...unsaid } = finding({ file: './src/a.ts' });
  assert.deepEqual(handedOver(worktree({ findings: [unsaid] })), [finding({ security: true })]);
  for (const over of [{ id: 'a login\nbypass' }, { severity: 'High' }, { file: '../x' }, { file: '/etc/x' }, { file: 'a`b' }, { line: '3' }, { text: '' }, { text: 'x'.repeat(60_001) }])
    assert.throws(() => handedOver(worktree({ findings: [finding(), finding(over)] })), /findings/, JSON.stringify(over).slice(0, 80));
});

test('review record: a record goes once its pull request closed and it is past the days kept', () => {
  for (const pr of [11, 12, 13]) publishAs(review({ repo: 'o/prune', pr }), [finding()], false);
  const old = new Date(Date.now() - 8 * 86_400_000);
  for (const pr of [11, 12]) utimesSync(recordFile('o%2Fprune', pr), old, old);
  pruneRecords('o/prune', 7, (pr) => pr !== 12);
  assert.deepEqual([11, 12, 13].map((pr) => existsSync(recordFile('o%2Fprune', pr))), [false, true, true]);
  assert.match(readFileSync(recordFile('o%2Fprune', 12), 'utf8'), /Evidence one\./);
});
