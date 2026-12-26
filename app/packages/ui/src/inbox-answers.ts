import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Ask } from './inbox-asks.ts';
import type { Decision } from './inbox-gates.tsx';
import { errorText, Refused } from './request.ts';

/** The owner's answer to an ask: on its way, refused with why, or taken with what cedarloom said. */
export interface Sent {
  state: 'sending' | 'failed' | 'done';
  answer: Decision | 'answer';
  said: string;
  /** The ask as it was then: its row keeps this form, and a newer question of the same step takes an answer again. */
  ask: Ask;
}

type SentAnswers = ReadonlyMap<string, Sent>;

/** The answer this view sent to `ask`; a newer question of the same step has none yet. */
export const sentOf = (sent: SentAnswers, { key, step }: Ask): Sent | undefined => {
  const answer = sent.get(key);
  const newer =
    answer?.state === 'done' && step?.question !== undefined && step.question.id !== answer.ask.step?.question?.id;
  return newer ? undefined : answer;
};

/** The answers this view sent, by ask, kept while it stays open: each reads what it changed again, after a refusal too. */
export const useSentAnswers = () => {
  const [sent, setSent] = useState<SentAnswers>(new Map());
  const queries = useQueryClient();
  const send = async (
    ask: Ask,
    answer: Sent['answer'],
    { request, reads }: { request: () => Promise<string>; reads: QueryKey },
  ): Promise<boolean> => {
    const note = (state: Sent['state'], said: string): void =>
      setSent((before) => new Map([...before, [ask.key, { state, answer, said, ask }]]));
    note('sending', '');
    try {
      note('done', await request());
      return true;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (!(error instanceof Refused)) reportError(error);
      note('failed', errorText(error));
      return false;
    } finally {
      void queries.invalidateQueries({ queryKey: reads });
    }
  };
  return { sent, send, isDone: (ask: Ask): boolean => sentOf(sent, ask)?.state === 'done' };
};
export type Answers = ReturnType<typeof useSentAnswers>;

/** An ask as it shows: `gone` once a read no longer holds it, though it keeps its place. */
export interface Shown {
  ask: Ask;
  gone: boolean;
}

/** Whether an ask still takes an answer. */
export const takes = ({ ask, gone }: Shown, { sent }: Answers): boolean => {
  const state = sentOf(sent, ask)?.state;
  return !gone && state !== 'done' && state !== 'sending';
};
