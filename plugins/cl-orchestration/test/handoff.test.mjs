import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoffArgs, runFacts, warmChat } from '../skills/coordinate/handoff.mjs';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const WANT = { model: 'claude-opus-5-5', account: 'bots@example.com' };
const RESULT = 'DONE\n\nModel: quoted in the body\n\nChat: c0ffee-1\nModel: claude-opus-5-5\nAccount: bots@example.com\nContext: 61000\nCompacted: no\n';
const CHATS = [{ id: 'c0ffee-1', lastActivityAt: Date.parse('2026-11-30T11:20:00Z'), closed: false }, { id: 'other', lastActivityAt: NOW, closed: false }];

test('handoff: a build starts a new chat of the builder bot that reads SOUL.md, then its prompt file', () => {
  assert.deepEqual(handoffArgs({ bot: 'cl-builder', chat: 'new', subject: 'acme/app#12 builder 0', prompt: '/b/prompts/acme+app+12-builder-0-x.md', soul: '/s/SOUL.md' }), [
    'orchestration', 'send', '--to', 'bot:cl-builder', '--type', 'handoff', '--chat', 'new', '--subject', 'acme/app#12 builder 0',
    '--body', 'Read /s/SOUL.md, then the prompt file /b/prompts/acme+app+12-builder-0-x.md.', '--json',
  ]);
});

test('handoff: a fix continues the chat of the last run while it is warm, read from the last lines of its result', () => {
  assert.deepEqual(runFacts(RESULT), { chat: 'c0ffee-1', model: 'claude-opus-5-5', account: 'bots@example.com', context: 61000, compacted: 'no' });
  assert.equal(warmChat(runFacts(RESULT), CHATS, WANT, NOW), 'c0ffee-1');
  assert.deepEqual(handoffArgs({ bot: 'cl-acme', chat: 'c0ffee-1', subject: 'acme/app#12 builder 1', prompt: '/b/p.md', soul: '/s/SOUL.md' }).slice(6, 8), ['--chat', 'c0ffee-1']);
});

test('handoff: another or an unknown model or account, an idle hour, 100k tokens of context, a compaction, a closed, unlisted or unmarked chat, a last activity that is no number or a missing fact starts a new chat', () => {
  const facts = runFacts(RESULT);
  const cold = [
    [{ ...facts, model: 'claude-sonnet-5' }, CHATS],
    [{ ...facts, account: 'other@example.com' }, CHATS],
    [{ ...facts, account: 'unknown' }, CHATS, { ...WANT, account: 'unknown' }],
    [facts, [{ ...CHATS[0], lastActivityAt: Date.parse('2026-11-30T11:00:00Z') }]],
    [{ ...facts, context: 100000 }, CHATS],
    [{ ...facts, compacted: 'yes' }, CHATS],
    [facts, [{ ...CHATS[0], closed: true }]],
    // A row without closed: false, or with its time as text, is not read as open.
    [facts, [{ id: 'c0ffee-1', lastActivityAt: CHATS[0].lastActivityAt, status: 'closed' }]],
    [facts, [{ ...CHATS[0], lastActivityAt: String(CHATS[0].lastActivityAt) }]],
    [facts, [CHATS[1]]],
    [runFacts('DONE\nChat: c0ffee-1\nModel: claude-opus-5-5\nAccount: bots@example.com\nCompacted: no\n'), CHATS],
    [runFacts('DONE\nChat: c0ffee-1\nModel: claude-opus-5-5\nAccount: bots@example.com\nContext: 61000\n'), CHATS],
    [runFacts(''), CHATS],
  ];
  for (const [f, chats, want = WANT] of cold) assert.equal(warmChat(f, chats, want, NOW), 'new', JSON.stringify({ f, chats, want }));
  // Idle just under an hour is still warm.
  assert.equal(warmChat(facts, [{ ...CHATS[0], lastActivityAt: Date.parse('2026-11-30T11:00:01Z') }], WANT, NOW), 'c0ffee-1');
});
