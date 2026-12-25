import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyPlan, fetchIssues, parsePlan, parseProposals, preview, trustedOnly } from '../src/backlog.mts';
import { issueTrust } from '../src/issue-trust.mts';
import {
  dismissProposal,
  fileProposal,
  foldProposals,
  listProposals,
  type Proposal,
  type ProposalEvent,
  proposalsFile,
  readProposalEvents,
  recordProposals,
  restoreProposal,
} from '../src/proposals.mts';

const BACKLOG_SCRIPT = fileURLToPath(new URL('../src/backlog.mts', import.meta.url));
const PROPOSALS_SCRIPT = fileURLToPath(new URL('../src/proposals.mts', import.meta.url));

const card = (issues: number[], overrides: object = {}) => ({
  title: `Handle issues ${issues.join(',')}`,
  issues,
  why: 'Duplicate work across tickets.',
  impact: 'Reduces triage noise.',
  evidence: 'src/index.ts:10',
  removal: false,
  body: 'Consolidate into one issue.',
  ...overrides,
});

const isThread = (v: unknown): v is { nodes: { body: unknown }[] } => typeof v === 'object' && v !== null && 'nodes' in v && Array.isArray(v.nodes);

// The event, which is a proposal.created one.
const created = (e: ProposalEvent | undefined) => {
  assert.ok(e?.event === 'proposal.created');
  return e;
};

test('backlog.mts and proposals.mts print --help and exit 0', () => {
  for (const script of [BACKLOG_SCRIPT, PROPOSALS_SCRIPT]) {
    const r = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Usage:/);
  }
});

test('backlog propose writes proposal.created (origin: backlog) to proposals.jsonl with deterministic fingerprints and creates zero tracker issues', () => {
  const stateHome = mkdtempSync(join(tmpdir(), 'propose-state-'));
  const bin = mkdtempSync(join(tmpdir(), 'poison-gh-'));
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "gh must not be called by propose" >&2\nexit 99\n', { mode: 0o755 });

  const inputFile = join(stateHome, 'proposals.json');
  writeFileSync(inputFile, JSON.stringify({
    repo: 'Acme/App',
    proposals: [card([5, 2], { title: 'Merge #5 and #2' }), card([9], { title: 'Split #9' })],
  }));

  const env = { ...process.env, XDG_STATE_HOME: stateHome, PATH: `${bin}${delimiter}${process.env['PATH']}` };

  // Dry run writes nothing
  const dry = spawnSync(process.execPath, [BACKLOG_SCRIPT, 'propose', inputFile, '--dry-run'], { env, encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).dryRun, true);
  assert.equal(existsSync(proposalsFile(env)), false);

  // Real propose writes proposal.created events directly to XDG_STATE_HOME/cedarloom/watcher/proposals.jsonl
  const res = spawnSync(process.execPath, [BACKLOG_SCRIPT, 'propose', inputFile], { env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  // Hardcoded SHA-256 of ["backlog","acme/app","issues 2,5"] and ["backlog","acme/app","issues 9"].
  const expectedFp1 = 'd5908d724bca6e865ccce56c7d03033154771ff060eaf75c19c263b0c44d5c23';
  const expectedFp2 = '52f1fe26a7253e854d018e9a6f4dcb0ada20b1f94bb65a09f33ee42396177140';
  assert.equal(out.file, join(stateHome, 'cedarloom', 'watcher', 'proposals.jsonl'));
  assert.deepEqual(out.added.map((a: Proposal) => a.fingerprint), [expectedFp1, expectedFp2]);
  assert.deepEqual(out.skipped, []);

  const events = readProposalEvents(proposalsFile(env));
  assert.equal(events.length, 2);
  assert.equal(events[0]!.event, 'proposal.created');
  assert.equal(created(events[0]).origin, 'backlog');
  assert.equal(created(events[0]).fingerprint, expectedFp1);
  assert.deepEqual(created(events[0]).issues, [2, 5]);
  assert.equal(events[1]!.event, 'proposal.created');
  assert.equal(created(events[1]).origin, 'backlog');
  assert.equal(created(events[1]).fingerprint, expectedFp2);

  // Reordering issues or changing title/case yields the exact same fingerprint and is skipped
  const reorderedFile = join(stateHome, 'proposals-reordered.json');
  writeFileSync(reorderedFile, JSON.stringify({
    repo: 'acme/app',
    proposals: [card([2, 5], { title: 'Different wording for 2 and 5' })],
  }));
  const dup = spawnSync(process.execPath, [BACKLOG_SCRIPT, 'propose', reorderedFile], { env, encoding: 'utf8' });
  assert.equal(dup.status, 0, dup.stderr);
  const dupOut = JSON.parse(dup.stdout);
  assert.deepEqual(dupOut.added, []);
  assert.equal(dupOut.skipped.length, 1);
  assert.equal(dupOut.skipped[0].fingerprint, expectedFp1);
  assert.equal(dupOut.skipped[0].why, 'already proposed');
});

test('dismissing a proposal suppresses its fingerprint permanently across future backlog propose runs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'propose-dismiss-'));
  const file = join(dir, 'proposals.jsonl');
  const t1 = new Date('2026-12-16T09:00:00Z');
  const t2 = new Date('2026-12-16T09:05:00Z');
  const t3 = new Date('2026-12-16T09:10:00Z');

  const { proposals } = parseProposals({ repo: 'acme/app', proposals: [card([3, 1])] });
  const first = recordProposals({ origin: 'backlog', repo: 'acme/app', items: proposals, now: t1, file });
  assert.equal(first.added.length, 1);
  const id = first.added[0]!.id;

  const dismissed = dismissProposal({ id, reason: 'duplicate of roadmap', now: t2, file });
  assert.equal(dismissed.status, 'dismissed');
  assert.equal(dismissed.reason, 'duplicate of roadmap');

  // Default list (open) omits it; dismissed status includes it
  assert.deepEqual(listProposals({ file }), []);
  const all = listProposals({ status: 'dismissed', file });
  assert.equal(all.length, 1);
  assert.equal(all[0]!.dismissReason, 'duplicate of roadmap');

  // Re-proposing same issue cluster is permanently suppressed
  const second = recordProposals({ origin: 'backlog', repo: 'acme/app', items: proposals, now: t3, file });
  assert.deepEqual(second.added, []);
  assert.equal(second.skipped.length, 1);
  assert.equal(second.skipped[0]!.why, 'suppressed (dismissed)');

  // Filing or re-dismissing a dismissed proposal is refused
  assert.throws(() => dismissProposal({ id, file }), /already dismissed/);
  assert.throws(() => fileProposal({ id, file, gh: () => { throw new Error('must not call gh'); } }), /was dismissed/);
});

test('restoring a dismissed proposal opens it again, and an open one is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'propose-restore-'));
  const file = join(dir, 'proposals.jsonl');
  const { proposals } = parseProposals({ repo: 'acme/app', proposals: [card([7])] });
  const id = recordProposals({ origin: 'backlog', repo: 'acme/app', items: proposals, now: new Date('2026-12-16T09:00:00Z'), file }).added[0]!.id;
  dismissProposal({ id, now: new Date('2026-12-16T09:05:00Z'), file });

  assert.equal(restoreProposal({ id, now: new Date('2026-12-16T09:10:00Z'), file }).status, 'open');
  const [open] = listProposals({ file });
  assert.equal(open!.id, id);
  assert.equal(open!.updatedAt, '2026-12-16T09:10:00.000Z');
  assert.throws(() => restoreProposal({ id, file }), /is open, not dismissed/);

  // Dismissed as fixed, it is replaced by its recurrence, which restore leaves to the recurrence.
  dismissProposal({ id, type: 'fixed', now: new Date('2026-12-16T09:15:00Z'), file });
  const next = recordProposals({ origin: 'backlog', repo: 'acme/app', items: proposals, now: new Date('2026-12-16T09:20:00Z'), file }).added[0]!.id;
  assert.throws(() => restoreProposal({ id, file }), new RegExp(`was replaced by ${next}`));
});

test('filing an open proposal creates a tracker issue via IssueProvider, appends removal notice, records proposal.filed and prevents duplicate filing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'propose-file-'));
  const file = join(dir, 'proposals.jsonl');
  const { proposals } = parseProposals({
    repo: 'acme/app',
    proposals: [card([4], { title: 'Close obsolete feature', removal: true, body: 'Remove deprecated hook.' })],
  });
  const created = recordProposals({ origin: 'backlog', repo: 'acme/app', items: proposals, now: new Date('2026-12-16T09:00:00Z'), file });
  const id = created.added[0]!.id;

  const calls: { args: string[]; input: string | undefined }[] = [];
  const fakeGh = (args: string[], input?: string) => {
    calls.push({ args, input });
    if (args[0] === 'issue' && args[1] === 'create') return 'https://github.com/acme/app/issues/88\n';
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };

  const filed = fileProposal({ id, gh: fakeGh, now: new Date('2026-12-16T09:05:00Z'), file });
  assert.equal(filed.status, 'filed');
  assert.equal(filed.issue, 88);
  assert.equal(filed.url, 'https://github.com/acme/app/issues/88');
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.input!, /Remove deprecated hook\./);
  assert.match(calls[0]!.input!, /cl:removal-ok/);

  // Folded state records filed metadata; double filing and re-proposing are prevented
  const folded = foldProposals(readProposalEvents(file));
  assert.equal(folded.length, 1);
  assert.equal(folded[0]!.status, 'filed');
  assert.equal(folded[0]!.issue, 88);
  assert.throws(() => fileProposal({ id, gh: fakeGh, file }), /already filed/);
  const again = recordProposals({ origin: 'backlog', repo: 'acme/app', items: proposals, file });
  assert.deepEqual(again.added, []);
  assert.equal(again.skipped[0]!.why, 'already filed as #88');

  // Verify JSONL has exactly proposal.created followed by proposal.filed
  const rawLines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rawLines.map((e) => e.event), ['proposal.created', 'proposal.filed']);
});

test('proposals file on GitLab refuses a stored text with a quick action the guard keeps from a session, and the proposal stays open', () => {
  const home = mkdtempSync(join(tmpdir(), 'propose-gitlab-'));
  mkdirSync(join(home, 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), '{"providers":{"issues":"gitlab"}}');
  const file = join(home, 'cedarloom', 'watcher', 'proposals.jsonl');
  const { proposals } = parseProposals({ repo: 'acme/app', proposals: [card([1], { body: 'Consolidate.\n\n/label ~"cl:removal-ok"' }), card([2])] });
  const [quick, plain] = recordProposals({ origin: 'backlog', repo: 'acme/app', items: proposals, file }).added;
  const filed = (id: string) => spawnSync(process.execPath, [PROPOSALS_SCRIPT, 'file', id], { cwd: home, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, GITLAB_HOST: 'http://127.0.0.1:1', GITLAB_TOKEN: 'test-token' } });
  const refused = filed(quick!.id);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /refused by guard: .*\[gitlab-owner-label\]/);
  assert.deepEqual(foldProposals(readProposalEvents(file)).map((p) => p.status), ['open', 'open']);
  // Without one the call reaches the host, which is not there.
  const sent = filed(plain!.id);
  assert.equal(sent.status, 1);
  assert.match(sent.stderr, /^fetch failed/);
});

test('proposals.jsonl rejects malformed proposal events on read and empty URLs on file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'propose-invalid-'));
  const badFile = join(dir, 'bad.jsonl');
  writeFileSync(badFile, `${JSON.stringify({ event: 'proposal.created', id: 'abcdef012345', fingerprint: 'a'.repeat(64), at: '2026-12-16T09:00:00Z' })}\n`);
  assert.throws(() => readProposalEvents(badFile), /invalid proposal\.created event/);

  const goodFile = join(dir, 'good.jsonl');
  const { proposals } = parseProposals({ repo: 'acme/app', proposals: [card([7])] });
  const id = recordProposals({ origin: 'backlog', repo: 'acme/app', items: proposals, file: goodFile }).added[0]!.id;
  assert.throws(() => fileProposal({ id, file: goodFile, gh: () => '' }), /returned no issue URL/);
});

test('packages/watcher/src/backlog.mts fetch stops on RATE_LIMIT without retry and --trusted-only strips untrusted text', () => {
  let calls = 0;
  const limited = () => { calls++; throw Object.assign(new Error('failed'), { stderr: 'gh: API rate limit exceeded for user ID 1' }); };
  const inv = fetchIssues('acme/app', 'open', limited, () => new Date('2026-12-16T09:00:00Z'));
  assert.equal(calls, 1);
  assert.equal(inv.complete, false);
  assert.match(inv.failures[0]!.error, /API rate limit exceeded/);

  const filtered = trustedOnly([
    { number: 1, title: 'Trusted', body: 'ok', author: { login: 'owner' }, editors: [], comments: { nodes: [{ author: { login: 'outsider' }, editors: [], body: 'evil' }, { author: { login: 'owner' }, editors: [], body: 'note' }, { author: { login: 'owner' }, editors: [{ author: 'outsider', association: 'NONE' }], body: 'changed' }] } },
    { number: 2, title: 'Untrusted', body: 'bad', author: { login: 'outsider' }, editors: [], comments: { nodes: [] } },
    { number: 3, title: 'Edited', body: 'bad', author: { login: 'owner' }, editors: [{ author: null, association: 'NONE' }], comments: { nodes: [{ author: { login: 'owner' }, editors: [], body: 'note' }] } },
    // Its provider lists no editors, so it is read by itself.
    { number: 4, title: 'Listed', body: 'listed', author: { login: 'owner' }, comments: { nodes: [{ author: { login: 'owner' }, body: 'listed' }] } },
  ], issueTrust({ repo: 'acme/app', home: 'acme/app', cfg: { trustedAuthors: [], providers: { issues: 'gitlab', repository: 'gitlab' } }, writes: (login) => login === 'owner' }), {
    read: () => ({ author: 'owner', association: 'NONE', editors: [], number: 4, title: 'Read', state: 'OPEN', labels: [], repo: 'acme/app', pullRequest: false, body: 'read', at: '', url: '' }),
    comments: () => [{ author: 'owner', association: 'NONE', editors: [{ author: 'outsider', association: 'NONE' }], body: 'read', at: '', url: '' }],
  }, 'acme/app');
  assert.deepEqual(filtered.map((i) => {
    const comments = i['comments'];
    assert.ok(isThread(comments));
    return [i['title'], i['body'], comments.nodes.map((c) => c.body)];
  }), [['Trusted', 'ok', [null, 'note', null]], [null, null, []], [null, null, []], ['Read', 'read', [null]]]);
});

test('packages/watcher/src/backlog.mts preview and applyPlan handle dry-run and defer (cl:deferred)', () => {
  const PLANNED = '2026-11-30T09:00:00Z';
  const p = parsePlan({
    id: 'p1',
    repo: 'acme/app',
    actions: [
      { id: 'a1', issue: 7, kind: 'defer', updatedAt: PLANNED, approved: true },
      { id: 'a2', issue: 8, kind: 'close', reason: 'not planned', updatedAt: PLANNED, approved: false },
    ],
  });
  const dry = preview(p, []);
  assert.deepEqual(dry.map((a) => [a.id, a.status]), [['a1', 'would run'], ['a2', 'not approved']]);

  const labels: { name: string }[] = [];
  const issue = { state: 'OPEN', stateReason: null, updatedAt: PLANNED, title: 'T', body: 'B', labels, milestone: null, comments: [] };
  const gh = (args: string[]) => {
    if (args[1] === 'user') return 'me\n';
    if (args[0] === 'repo') return 'WRITE\n';
    if (args[0] === 'api') return '';
    if (args[1] === 'view') return JSON.stringify(issue);
    if (args[1] === 'edit') {
      issue.labels.push({ name: args[args.indexOf('--add-label') + 1]! });
      issue.updatedAt = '2026-12-01T09:00:01Z';
      return '';
    }
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  const recorded: object[] = [];
  const res = applyPlan(p, [], { gh, now: () => new Date('2026-12-01T10:00:00Z'), record: (e) => recorded.push(e) });
  assert.deepEqual(res.done, ['a1']);
  assert.deepEqual(res.notApproved, ['a2']);
  assert.deepEqual(issue.labels, [{ name: 'cl:deferred' }]);
});
