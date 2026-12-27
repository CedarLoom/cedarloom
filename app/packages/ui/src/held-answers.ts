import type { OwnerAnswer } from '@cedarloom/core';
import { useQueryClient } from '@tanstack/react-query';
import type { Api } from './api.ts';
import { type Answer, dataOf, received, useAnswer } from './load.tsx';
import type { components } from './openapi.d.ts';
import { accepted } from './request.ts';

type HeldAnswers = components['schemas']['HeldAnswers'];
/** An answer of the owner as the server has it: held, on its way, taken or refused. */
export type HeldAnswer = HeldAnswers['answers'][number];

const KEY = ['held'];

/**
 * The answers the server holds or sent since it started, when that list arrived, and what changes it: `give` holds the
 * answers of one press, or sends them at once with `now`. Each change throws its refusal and gives the list after it.
 */
export const useHeldAnswers = (client: Api) => {
  const queries = useQueryClient();
  const { answered, refresh } = useAnswer(KEY, () => client.GET('/api/held'));
  const kept = async (answer: Answer<HeldAnswers>): Promise<HeldAnswer[]> => {
    const { answers } = accepted(answer);
    // A read on its way may hold the list before the change.
    await queries.cancelQueries({ queryKey: KEY });
    queries.setQueryData(KEY, received(answer));
    return answers;
  };
  return {
    list: dataOf(answered)?.answers ?? [],
    arrived: answered === null || answered === 'unreachable' ? 0 : (answered.arrived ?? 0),
    refresh,
    give: async (answers: readonly OwnerAnswer[], now: boolean) =>
      kept(await client.POST('/api/held', { body: { answers: [...answers], now } })),
    takeBack: async (ids: string[]) => kept(await client.POST('/api/held/take-back', { body: { ids } })),
    sendNow: async (ids: string[]) => kept(await client.POST('/api/held/send', { body: { ids } })),
  };
};
