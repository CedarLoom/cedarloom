import { answerId, type OwnerAnswer } from '@cedarloom/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import type { Api } from './api.ts';
import { changeKept, keepAnswers, type KeptAnswer, keptAnswers, useKeptAnswers } from './kept-answers.ts';
import { sendKept } from './kept-send.ts';
import { type Answer, type Answered, dataOf, refusalText, received, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted } from './request.ts';

type HeldAnswers = components['schemas']['HeldAnswers'];
type OnServer = HeldAnswers['answers'][number];
/**
 * An answer of the owner: held by the server, on its way, taken or refused; or in this browser alone, kept until the app
 * answers again or not used, with why.
 */
export type HeldAnswer = Omit<OnServer, 'state'> & { state: OnServer['state'] | KeptAnswer['state'] };

const KEY = ['held'];

/** Why an answer kept in this browser was not used, null for any other. */
export const unusedText = ({ state }: HeldAnswer): string | null =>
  state === 'commit' || state === 'risk' || state === 'text' || state === 'closed'
    ? text('ui.outbox.unused', { why: state })
    : null;

/** Why an answer did not count: refused by cedarloom, or kept here and not used; null for any other. */
export const refusedText = (one: HeldAnswer): string | null =>
  one.refusal === null ? unusedText(one) : refusalText(one.refusal);

// The answers of the server and of this browser, whose own stands for the server's to the same.
const merged = (server: readonly OnServer[], kept: readonly KeptAnswer[]): HeldAnswer[] => [
  ...server.filter(({ id }) => !kept.some((one) => one.id === id)),
  ...kept.map((one) => ({ ...one, leavesInMs: 0, said: '', refusal: null })),
];

const NO_CONNECTION = 'No connection to the app';

const serverList = (answered: Answered<HeldAnswers>): readonly OnServer[] => dataOf(answered)?.answers ?? [];

// Sends a change to the server and shows the list after it.
const changer =
  (client: Api | null, queries: QueryClient) =>
  async (send: (api: Api) => Promise<Answer<HeldAnswers>>): Promise<HeldAnswer[]> => {
    // As fetch throws where no answer comes.
    if (client === null) throw new TypeError(NO_CONNECTION);
    const answer = await send(client);
    const { answers } = accepted(answer);
    // A read on its way may hold the list before the change.
    await queries.cancelQueries({ queryKey: KEY });
    queries.setQueryData(KEY, received(answer));
    return merged(answers, keptAnswers());
  };

/**
 * The answers the server holds or sent since it started, when that list arrived, those this browser keeps, and what
 * changes them: `give` holds the answers of one press, or sends them at once with `now`. Without a connection it keeps
 * them here, but never one with `now`, which rests on what the owner saw a moment ago. Each change throws its refusal and
 * gives the list after it. `client` is null before a session opens.
 */
export const useHeldAnswers = (client: Api | null) => {
  const queries = useQueryClient();
  const { answered, refresh } = useAnswer(KEY, client === null ? null : () => client.GET('/api/held'));
  const kept = useKeptAnswers();
  const change = changer(client, queries);
  const post = (answers: OwnerAnswer[], now: boolean) =>
    change((api) => api.POST('/api/held', { body: { answers, now } }));
  const postBack = (ids: string[]) => change((api) => api.POST('/api/held/take-back', { body: { ids } }));
  return {
    list: merged(serverList(answered), kept),
    arrived: answered === null || answered === 'unreachable' ? 0 : (answered.arrived ?? 0),
    refresh,
    give: async (answers: readonly OwnerAnswer[], now: boolean): Promise<HeldAnswer[]> => {
      const ids = new Set(answers.map(answerId));
      // Why an earlier answer to the same was not used is read by now.
      if (keptAnswers().some(({ id }) => ids.has(id))) changeKept((all) => all.filter(({ id }) => !ids.has(id)));
      try {
        return await post([...answers], now);
      } catch (error) {
        // A TypeError is what fetch throws where no answer came.
        if (now || !(error instanceof TypeError)) throw error;
        keepAnswers(answers);
        refresh();
        return merged(serverList(answered), keptAnswers());
      }
    },
    // shortcut: one whose request arrived but not its reply still goes out after its 10 seconds, ask the server too once
    // that happens in practice.
    takeBack: async (ids: string[]): Promise<HeldAnswer[]> => {
      const here = new Set(keptAnswers().map(({ id }) => id));
      if (ids.some((id) => here.has(id))) changeKept((all) => all.filter(({ id }) => !ids.includes(id)));
      const there = ids.filter((id) => !here.has(id));
      return there.length === 0 ? merged(serverList(answered), keptAnswers()) : postBack(there);
    },
    sendNow: (ids: string[]) => change((api) => api.POST('/api/held/send', { body: { ids } })),
    sendKept: async (): Promise<void> => {
      if (client === null) return;
      try {
        await sendKept(client, (answers) => post(answers, false), postBack);
      } catch (error) {
        // The connection broke again: they stay kept until it is back.
        if (!(error instanceof TypeError)) throw error;
        refresh();
      }
    },
  };
};
