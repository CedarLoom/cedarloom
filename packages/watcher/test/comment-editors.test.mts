// Comments and reviews somebody else edited: they steer no worker and answer nothing (issue-trust.mts, watch.mts, runs/decisions.mts, plan.mts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LABELS } from '@cedarloom/config/config';
import type { Editor } from '@cedarloom/contracts/tracker';
import { gh } from './flow-runner-env.mts';
import { UNEDITED } from './unedited.mts';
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
const context = (texts: Text[], over: Partial<Context> = {}): Context => ({
  threads: () => [], unsigned: () => false, texts, trust: { writes: (login) => login === 'collab', trustedAuthors: [], reviewBots: [] }, headDate: '2026-12-01T09:00:00Z', sessionEnd: null,
  running: false, waiting: false, needsOwner: { labelled: null, unlabelled: null }, labels: LABELS, resume: false, merge: true, paused: false, defaultBranch: 'main', defaultHead: null, redFixes: [], redHeads: () => [],
  contains: () => true, self: 'me', codeOwners: [], fixBots: () => true, followUps: 2, ...over,
});
const text = (author: string, body: string, at: string, editors: Editor[] = [], over: Partial<Text> = {}): Text => ({ kind: 'comment', author, association: 'COLLABORATOR', body, at, url: `u:${at}`, editors, ...over });

test('comment editors: a change request another account edited goes to the owner and to no worker, until the label is removed or its thread is resolved', () => {
  const review = (editors: Editor[], over: Partial<Text> = { kind: 'review', state: 'CHANGES_REQUESTED' }) => text('collab', 'rename foo', '2026-12-01T10:00:00Z', editors, over);
  assert.equal(decide(pr(), context([review([])])).action, 'follow-up');
  assert.equal(decide(pr(), context([review(by('collab', 'me'))], { trust: { writes: (l) => l === 'collab', trustedAuthors: ['me'], reviewBots: [] } })).action, 'follow-up');
  for (const editor of ['stranger', null]) {
    const held = decide(pr(), context([review(by('collab', editor))]));
    assert.equal(held.action, 'needs-human');
    assert.match('comment' in held ? held.comment ?? '' : '', /u:2026-12-01T10:00:00Z/);
  }
  assert.equal(decide(pr(), context([review(by('stranger'))], { needsOwner: { labelled: '2026-12-01T11:00:00Z', unlabelled: '2026-12-01T12:00:00Z' } })).action, 'merge');
  assert.equal(decide(pr(), context([review(by('stranger'))], { needsHuman: 'never' })).action, 'wait');
  // No open thread holds this one.
  assert.equal(decide(pr(), context([review(by('stranger'), { kind: 'review comment', thread: '1' })])).action, 'merge');
});

test('comment editors: a reply resumes nothing once another account edited it or the question it answers', () => {
  const asked = questionComment({ text: 'Which name?', options: { A: { label: 'foo' }, B: { label: 'bar' } }, recommended: 'B', why: 'Shorter.' });
  const action = (question: Editor[], reply: Editor[]) => decide(pr([LABELS.needsHuman]), context([
    text('me', `${asked}${AGENT}`, '2026-12-01T10:00:00Z', question, { association: 'OWNER' }), text('collab', 'B', '2026-12-01T10:30:00Z', reply),
  ], { resume: true, needsOwner: { labelled: '2026-12-01T10:00:01Z', unlabelled: null } })).action;
  assert.deepEqual([action([], []), action(by('me'), by('collab')), action(by('stranger'), []), action([], by('stranger'))], ['follow-up', 'follow-up', 'skip', 'skip']);
});

test('comment editors: a reply on an issue counts by its editors, and a question another account edited asks nothing', () => {
  const comment = (node: string, author: string, body: string, at: string, edited: boolean) => ({ author, association: 'OWNER', body, at: `2026-12-02T0${at}:00:00Z`, url: node, node, edited });
  const replies = (questionBy: string | null, replyBy: string | null) => {
    const names = [questionBy, replyBy].filter((l) => l !== null);
    gh({
      comments: [comment('Q', 'me', `CedarLoom follow-up question:\n\n> Which way?${AGENT}`, '1', questionBy !== null), comment('R', 'owner', 'B', '2', replyBy !== null)],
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
