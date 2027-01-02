import { answerId, type OwnerAnswer } from '@cedarloom/core';
import { expect, it } from 'vitest';
import type { KeptAnswer } from './kept-answers.ts';
import { fateOf, type Reads } from './kept-fate.ts';

const HEAD = '0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d';
const GIVEN = 1000;

const approval: OwnerAnswer = { kind: 'gate', repo: 'acme/app', pr: 15, head: HEAD, decision: 'approve', title: '' };
const letter: OwnerAnswer = { kind: 'question', target: 'acme/docs#9', question: 'IC_1', letter: 'B', title: '' };
const kept = (answer: OwnerAnswer): KeptAnswer => ({ id: answerId(answer), press: GIVEN, answer, state: 'kept' });

const gate = { repo: 'acme/app', pr: 15, risk: 'high' as const, head: HEAD, openedAt: '2026-11-19T03:00:00.000Z' };
const reads = (over: Partial<Reads> = {}): Reads => ({
  held: [],
  gates: { open: [gate], readAt: GIVEN + 1 },
  steps: { open: [], readAt: GIVEN + 1 },
  ...over,
});
const onServer = (answer: OwnerAnswer, state: 'held' | 'sending' | 'done'): Reads => {
  const one = { id: answerId(answer), press: 1, answer, state, leavesInMs: 0, said: '', refusal: null };
  return reads({ held: [one] });
};

it('kept answer: an approval goes out for its own commit alone, and never for a change that is critical by now', () => {
  const gated = (over: object) => reads({ gates: { open: [{ ...gate, ...over }], readAt: GIVEN + 1 } });
  expect(fateOf(kept(approval), reads())).toBe('send');
  expect(fateOf(kept(approval), gated({ head: `f1${HEAD.slice(2)}` }))).toBe('commit');
  expect(fateOf(kept(approval), gated({ risk: 'critical' }))).toBe('risk');
  expect(fateOf(kept(approval), gated({ risk: null }))).toBe('risk');
  expect(fateOf(kept({ ...approval, decision: 'reject' }), gated({ risk: 'critical' }))).toBe('send');
});

it('kept answer: a plan answer goes out for its own text alone, but for not now', () => {
  const head = 'a'.repeat(64);
  const build: OwnerAnswer = { kind: 'plan', target: 'acme/app#7', head, choice: 'build', title: '' };
  const step = { kind: 'plan', target: 'acme/app#7', reason: '', page: 'https://github.com/acme/app/issues/7' };
  const waits = (textHash: string) => reads({ steps: { open: [{ ...step, textHash }], readAt: GIVEN + 1 } });
  expect(fateOf(kept(build), waits(head))).toBe('send');
  expect(fateOf(kept(build), waits('b'.repeat(64)))).toBe('text');
  expect(fateOf(kept({ ...build, choice: 'hold' }), waits('b'.repeat(64)))).toBe('send');
  expect(fateOf(kept(build), reads())).toBe('closed');
});

it('kept answer: only a whole read made after it was given drops it, any other leaves it to cedarloom', () => {
  expect(fateOf(kept(letter), reads())).toBe('closed');
  expect(fateOf(kept(letter), reads({ steps: { open: [], readAt: null } }))).toBe('send');
  expect(fateOf(kept(letter), reads({ steps: { open: [], readAt: GIVEN - 1 } }))).toBe('send');
});

it('kept answer: one the server took already does not go out again, and another choice than that one says so', () => {
  expect(fateOf(kept(approval), onServer(approval, 'done'))).toBe('there');
  expect(fateOf(kept(approval), onServer(approval, 'sending'))).toBe('there');
  expect(fateOf(kept(approval), onServer({ ...approval, decision: 'reject' }, 'done'))).toBe('closed');
});
