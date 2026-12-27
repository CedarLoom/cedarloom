import { AnswerIds, answerId, AnswersGiven, type HeldAnswers, type OwnerAnswer } from '@cedarloom/core';
import type { Request } from '@playwright/test';
import type { Answers } from './fixtures.ts';

// How an answer ended that cedarloom refused for `why`, or took.
const endOf = (why: string | null): Pick<HeldAnswers['answers'][number], 'state' | 'refusal'> =>
  why === null
    ? { state: 'done', refusal: null }
    : {
        state: 'failed',
        refusal: { code: 'command.failed', params: { command: 'cedarloom', exitCode: 2, message: why } },
      };

/**
 * The answers the app's server holds, as its routes give them: `pass` lets time go by and sends what is due, `end` ends the
 * server and starts another, and `sent` lists what went out. `refuse` says why cedarloom refuses an answer, null to take it.
 */
export const heldStore = (refuse: (answer: OwnerAnswer) => string | null = () => null) => {
  let list: HeldAnswers['answers'] = [];
  let press = 0;
  const sent: OwnerAnswer[] = [];
  const send = (one: HeldAnswers['answers'][number]): void => {
    const why = refuse(one.answer);
    if (why === null) sent.push(one.answer);
    Object.assign(one, { leavesInMs: 0, ...endOf(why) });
  };
  const listed = (): [number, unknown] => [200, { answers: list }];
  const picked = (request: Request) => {
    const { ids } = AnswerIds.parse(request.postDataJSON());
    return list.filter(({ id }) => ids.includes(id));
  };
  const answers: Answers = {
    'GET /api/held': listed,
    'POST /api/held': (request) => {
      const { answers: given, now } = AnswersGiven.parse(request.postDataJSON());
      press += 1;
      for (const answer of given) {
        const id = answerId(answer);
        if (list.some((other) => other.id === id && other.state === 'done')) continue;
        const one = { id, press, answer, state: 'held' as const, leavesInMs: 10_000, said: '', refusal: null };
        list = [...list.filter((other) => other.id !== id), one];
        if (now) send(one);
      }
      return listed();
    },
    'POST /api/held/take-back': (request) => {
      const back = new Set(picked(request).filter(({ state }) => state === 'held' || state === 'failed'));
      list = list.filter((one) => !back.has(one));
      return listed();
    },
    'POST /api/held/send': (request) => {
      for (const one of picked(request)) if (one.state === 'held') send(one);
      return listed();
    },
  };
  const pass = (ms: number): void => {
    for (const one of list.filter(({ state }) => state === 'held')) {
      one.leavesInMs -= ms;
      if (one.leavesInMs <= 0) send(one);
    }
  };
  const end = (): void => {
    list = [];
  };
  return { answers, sent, pass, end };
};
