// Comments and reviews somebody else edited: they steer no worker and answer nothing (issue-trust.mts, watch.mts, runs/decisions.mts, plan.mts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LABELS } from '@cedarloom/config/config';
import type { Editor } from '@cedarloom/contracts/tracker';
import { gh } from './flow-runner-env.mts';
import { UNEDITED } from './unedited.mts';
import { answersAt } from './answers.mts';
import type { NeedsHuman } from '@cedarloom/shared/ranks';
import type { Pr, Text } from '../src/records/pull-request.mts';

const { decide, questionComment } = await import('../src/watch.mts');
const { questionOn } = await import('../src/runs/decisions.mts');
const { acceptPlan, planBody } = await import('../src/plan.mts');

const AGENT = '\n\n<!-- cedarloom: agent -->', HEAD = 'a'.repeat(40);
const by = (...logins: (string | null)[]): Editor[] => logins.map((author) => ({ author, association: 'NONE' }));

type Context = Parameters<typeof decide>[1];
const pr = (labels: string[] = []): Pr => ({
  number: 7, url: 'https://github.com/o/r/pull/7', title: 'x', headRefName: 'feat/x', headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false,
  labels: labels.map((name) => ({ name })), mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', author: { login: 'me' }, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  checks: [{ name: 'checks', workflow: 'ci', state: 'completed', conclusion: 'SUCCESS', runId: null, startedAt: '2026-12-01T10:00:00Z', completedAt: '2026-12-01T10:05:00Z', url: '', by: null }],
});
const context = (texts: Text[], { needsHuman, ...over }: Partial<Context> & { needsHuman?: NeedsHuman } = {}): Context => ({
  answers: answersAt({ questions: needsHuman }), risk: 'medium',
  threads: () => [], rules: () => ({ violations: [], unchecked: [], hidden: [] }), texts, trust: { writes: (login) => login === 'collab', trustedAuthors: [], reviewBots: [] }, lastEnd: () => 0, headDate: '2026-12-01T09:00:00Z', sessionEnd: null,
  running: false, waiting: false, needsOwner: { labelled: null, unlabelled: null }, labels: LABELS, resume: false, merge: true, watchOnly: false, defaultBranch: 'main', defaultHead: null, redFixes: [],
  contains: () => true, self: 'me', codeOwners: [], followUps: 2, ...over,
});
const text = (author: string, body: string, at: string, editors: Editor[] = [], over: Partial<Text> = {}): Text => ({ kind: 'comment', author, association: 'COLLABORATOR', body, at, url: `u:${at}`, editors, ...over });

const review = (editors: Editor[], over: Partial<Text> = {}) => text('collab', 'rename foo', '2026-12-01T10:00:00Z', editors, { kind: 'review', state: 'CHANGES_REQUESTED', ...over });
const said = (body: string, at: string, editors: Editor[] = []) => text('me', `${body}${AGENT}`, at, editors, { association: 'OWNER' });
const stranger = by('stranger');

test('comment editors: a change request another account edited goes to the owner and to no worker, until the label goes after the comment that names it', () => {
  assert.equal(decide(pr(), context([review([])])).action, 'follow-up');
  assert.equal(decide(pr(), context([review(by('collab', 'me'))], { trust: { writes: (l) => l === 'collab', trustedAuthors: ['me'], reviewBots: [] } })).action, 'follow-up');
  for (const editors of [by('collab', 'stranger'), by(null)]) {
    const left = decide(pr(), context([review(editors)]));
    assert.equal(left.action, 'needs-human');
    const notice = said('comment' in left ? left.comment ?? '' : '', '2026-12-01T11:00:00Z');
    const labels = (labelled: string | null, unlabelled: string | null) => decide(pr(), context([review(editors), notice], { needsOwner: { labelled, unlabelled } }));
    // The label not on yet, then removed; a removal from before the comment settles nothing.
    assert.deepEqual([labels(null, null).action, 'comment' in labels(null, null)], ['needs-human', false]);
    assert.equal(labels('2026-12-01T11:00:01Z', '2026-12-01T12:00:00Z').action, 'merge');
    assert.equal(labels('2026-12-01T10:30:00Z', '2026-12-01T10:45:00Z').action, 'needs-human');
    // A notice another account edited names nothing.
    assert.equal(decide(pr(), context([review(editors), { ...notice, editors: stranger }], { needsOwner: { labelled: '2026-12-01T11:00:01Z', unlabelled: '2026-12-01T12:00:00Z' } })).action, 'needs-human');
  }
});

test('comment editors: an edited change request that came while the label was on for another reason goes to the owner once the label is off', () => {
  const needsOwner = { labelled: '2026-12-01T09:30:00Z', unlabelled: '2026-12-01T12:00:00Z' };
  assert.equal(decide(pr(), context([review(stranger)], { needsOwner })).action, 'needs-human');
});

test('comment editors: at needsHuman never an edited change request holds the merge alone', () => {
  const left = decide(pr(), context([review(stranger)], { needsHuman: 'never' }));
  assert.deepEqual([left.action, 'comment' in left && left.comment?.includes('\n- u:2026-12-01T10:00:00Z')], ['wait', true]);
  const blocked = decide({ ...pr(), mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }, context([review(stranger)], { needsHuman: 'never' }));
  assert.equal('comment' in blocked && blocked.comment?.includes('\n- u:2026-12-01T10:00:00Z'), true);
  const notice = said('comment' in left ? left.comment ?? '' : '', '2026-12-01T10:10:00Z');
  const anew = decide(pr(), context([review(stranger), notice, text('collab', 'rename bar', '2026-12-01T10:30:00Z')], { needsHuman: 'never' }));
  assert.deepEqual([anew.action, 'texts' in anew && anew.texts.map((t) => t.body)], ['follow-up', ['rename bar']]);
});

test('comment editors: a resolved thread settles an edited comment only once the owner was told of it', () => {
  for (const kind of ['comment', 'review comment'] as const) {
    const inThread = review(stranger, { kind, thread: '2' }), left = decide(pr(), context([inThread], { needsHuman: 'never' }));
    const notice = said('comment' in left ? left.comment ?? '' : '', '2026-12-01T11:00:00Z');
    assert.equal(decide(pr(), context([inThread])).action, 'needs-human');
    assert.equal(decide(pr(), context([inThread, notice], { needsHuman: 'never' })).action, 'merge');
  }
});

test('comment editors: a review bot\'s edited review goes to the owner, and so does the thread of its edited inline comment', () => {
  const trust = { writes: () => false, trustedAuthors: [], reviewBots: ['rabbit[bot]'] };
  const bot = (over: Partial<Text>) => ({ ...review(stranger, over), author: 'rabbit[bot]', association: 'NONE' });
  assert.equal(decide(pr(), context([bot({})], { trust })).action, 'needs-human');
  const inline = bot({ kind: 'review comment', thread: '1' });
  const threads = () => [{ id: 'T', comment: '1', bot: true, author: 'rabbit[bot]', path: 'a.ts', line: 1, outdated: false, url: 'the-thread', body: 'rename foo', answeredBy: null }];
  assert.equal(decide(pr(), context([{ ...inline, editors: [] }], { trust, threads })).action, 'follow-up');
  assert.equal(decide(pr(), context([inline], { trust, threads })).action, 'needs-human');
  // Its thread resolved, the comment asks for nothing.
  assert.equal(decide(pr(), context([inline], { trust })).action, 'merge');
});

test('comment editors: a follow-up count another account wrote into a comment answers no change request', () => {
  const count = `CedarLoom follow-up 1 of 2 at ${'b'.repeat(40)}: CI red: checks. A worker is on it. It got the trusted text up to 2026-12-01T10:00:00Z.`;
  assert.equal(decide(pr(), context([review([]), said(count, '2026-12-01T11:00:00Z')])).action, 'merge');
  assert.equal(decide(pr(), context([review([]), said(count, '2026-12-01T11:00:00Z', stranger)])).action, 'follow-up');
});

test('comment editors: a reply resumes nothing once another account edited it or the question it answers', () => {
  const asked = questionComment({ text: 'Which name?', options: { A: { label: 'foo' }, B: { label: 'bar' } }, recommended: 'B', why: 'Shorter.' });
  const action = (question: Editor[], reply: Editor[]) => decide(pr([LABELS.needsHuman]), context([
    text('me', `${asked}${AGENT}`, '2026-12-01T10:00:00Z', question, { association: 'OWNER' }), text('collab', 'B', '2026-12-01T10:30:00Z', reply),
  ], { resume: true, appBot: 'app[bot]', needsOwner: { labelled: '2026-12-01T10:00:01Z', unlabelled: null } })).action;
  assert.deepEqual([action([], []), action(by('me'), by('collab')), action(by('stranger'), []), action(by('app[bot]'), []), action([], by('stranger'))], ['follow-up', 'follow-up', 'skip', 'skip', 'skip']);
});

test('comment editors: a reply on an issue counts by its editors, and a question another account edited asks nothing', () => {
  const comment = (node: string, author: string, body: string, at: string, edited: boolean) => ({ author, association: 'OWNER', body, at: `2026-12-02T0${at}:00:00Z`, url: node, node, edited });
  const replies = (questionBy: string | null, replyBy: string | null) => {
    const names = [questionBy, replyBy].filter((l) => l !== null);
    gh({
      // An earlier question and its reply answer nothing of the newest one.
      comments: [comment('Q0', 'me', `CedarLoom follow-up question:\n\n> Which name?${AGENT}`, '0', false), comment('R0', 'owner', 'A', '1', false), comment('Q', 'me', `CedarLoom follow-up question:\n\n> Which way?${AGENT}`, '2', questionBy !== null), comment('R', 'owner', 'B', '3', replyBy !== null)],
      answers: [['nodes(ids', { data: { nodes: names.map((login) => ({ userContentEdits: { pageInfo: { hasNextPage: false }, nodes: [{ editor: { __typename: 'User', login } }] } })) } }]],
    });
    return questionOn('o/r', 1, { trustedAuthors: ['owner'], providers: { issues: 'github', repository: 'github' } }, { self: 'me' })?.replies.map((r) => r.body) ?? null;
  };
  assert.deepEqual([replies(null, null), replies(null, 'owner'), replies(null, 'stranger'), replies('stranger', null)], [['B'], ['B'], [], null]);
});

test('comment editors: an answer another account edited accepts no plan item and takes the label off', () => {
  const item = { n: 1, at: '2026-12-01T00:00:00Z', key: 'a', title: 'Title', why: 'w', impact: 'i', evidence: 'e', removal: false, body: 'Body' };
  const accept = (editor: string) => {
    const calls: string[] = [];
    const run = (args: string[]): string => {
      const line = args.join(' ');
      calls.push(line);
      if (line.startsWith('issue view 7 ')) return JSON.stringify({ state: 'OPEN', stateReason: null, title: 'Plan: backlog 2026-12-01', body: planBody([item], LABELS), labels: [{ name: LABELS.fromBacklog }, { name: LABELS.planAccepted }], createdAt: item.at, updatedAt: item.at });
      if (line.includes('nodes(ids')) return JSON.stringify({ data: { nodes: [{ userContentEdits: { pageInfo: { hasNextPage: false }, nodes: [{ editor: { __typename: 'User', login: editor } }] } }] } });
      if (line.includes('userContentEdits')) return UNEDITED;
      if (line.includes('/issues/7/events')) return JSON.stringify({ event: 'labeled', label: LABELS.planAccepted, actor: 'owner', at: '2026-12-03T00:00:00Z' });
      if (line.includes('/issues/7/comments')) return JSON.stringify({ author: 'owner', association: 'OWNER', body: 'accept 1', at: '2026-12-02T00:00:00Z', url: 'the-answer', node: 'C', edited: true });
      if (line.startsWith('api repos/o/r/issues/7 ')) return JSON.stringify({ author: 'owner', association: 'OWNER', body: planBody([item], LABELS), at: item.at, url: '', number: 7, title: 'Plan: backlog 2026-12-01', state: 'OPEN', labels: [], repo: 'o/r', pullRequest: false });
      if (line.includes('/collaborators/')) return JSON.stringify({ permission: line.includes('/owner/') ? 'admin' : 'read' });
      if (line.startsWith('issue create ')) return 'https://github.com/o/r/issues/8\n';
      return line.startsWith('issue list ') ? '[]' : '';
    };
    return { result: acceptPlan({ repo: 'o/r', n: 7, gh: run, ready: false }), calls };
  };
  const refused = accept('stranger');
  assert.match('refused' in refused.result ? refused.result.refused : '', /the-answer was edited/);
  assert.deepEqual(refused.calls.filter((c) => c.startsWith('issue create ')), []);
  assert.ok(refused.calls.includes('issue edit 7 -R o/r --remove-label cl:plan-accepted'));
  assert.deepEqual(accept('owner').result, { plan: 7, filed: [{ n: 1, issue: 8 }], dropped: [] });
});
