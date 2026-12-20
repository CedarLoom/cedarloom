import { expect, it } from 'vitest';
import { answeredOf } from './load.tsx';

const answer = { answer: { response: new Response(null, { status: 200 }), data: 1 }, kept: null };

it('answered refetch after failure: a read that failed stays unreachable while it is asked again, and shows its answer once it arrives', () => {
  expect(answeredOf({ status: 'error', data: undefined, errorUpdatedAt: 5 })).toBe('unreachable');
  expect(answeredOf({ status: 'pending', data: undefined, errorUpdatedAt: 5 })).toBe('unreachable');
  expect(answeredOf({ status: 'pending', data: undefined, errorUpdatedAt: 0 })).toBeNull();
  expect(answeredOf({ status: 'success', data: answer, errorUpdatedAt: 5 })).toBe(answer);
});
