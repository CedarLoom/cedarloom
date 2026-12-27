import { answerId, type OwnerAnswer, type QuestionLetter } from '@cedarloom/core';
import { useState } from 'react';
import type { Api } from './api.ts';
import { type HeldAnswer, useHeldAnswers } from './held-answers.ts';
import type { Ask } from './inbox-asks.ts';
import { type Decision, gateAnswer, gateTask } from './inbox-gates.tsx';
import { refusalText } from './load.tsx';
import { questionAnswer } from './owner-steps.tsx';
import { errorText, Refused } from './request.ts';

/** The owner's answer to an ask: given to the server, held there, on its way, refused with why, or taken with what cedarloom said. */
export interface Sent {
  state: 'giving' | HeldAnswer['state'];
  answer: Decision | 'answer';
  said: string;
  /** The server's name for the answer, by which it is taken back. */
  id: string | null;
  /** The ask as it was then: its row keeps this form, and a newer question of the same step takes an answer again. */
  ask: Ask;
}

// A press in this view: on its way to the server, not taken by it, or there.
interface Press {
  ask: Ask;
  answer: Sent['answer'];
  state: 'giving' | 'failed' | 'there';
  said: string;
}

const idOf = ({ gate, step }: Ask): string | null => {
  if (gate !== null) return answerId({ kind: 'gate', ...gate });
  return step?.question === undefined
    ? null
    : answerId({ kind: 'question', target: step.target, question: step.question.id });
};

const sentIn = (list: readonly HeldAnswer[], ask: Ask): Sent | undefined => {
  const id = idOf(ask);
  const held = list.find((one) => one.id === id);
  return (
    held && {
      state: held.state,
      answer: held.answer.kind === 'gate' ? held.answer.decision : 'answer',
      said: held.refusal === null ? held.said : refusalText(held.refusal),
      id,
      ask,
    }
  );
};

/** What the owner answers to an ask: a decision on its gate or a letter of its question; null for an ask that takes none. */
const answerOf = ({ gate, step, title }: Ask, answer: Decision | QuestionLetter): OwnerAnswer | null => {
  if (answer === 'approve' || answer === 'reject') return gate && gateAnswer(gate, answer, title);
  return step?.question === undefined ? null : questionAnswer(step.target, step.question.id, answer, title);
};

// Where the press `press` on an ask stands.
const sentBy = (list: readonly HeldAnswer[], { state, ask, answer, said }: Press): Sent | undefined =>
  state === 'there' ? sentIn(list, ask) : { state, answer, said, id: null, ask };

// Whether `ask` holds a question that came after the one of `before`.
const isNewer = ({ step }: Ask, before: Ask): boolean =>
  step?.question !== undefined && step.question.id !== before.step?.question?.id;

// Whether an approval of the ask's pull request was refused at another commit than the ask's.
const isPassedOver = (list: readonly HeldAnswer[], { gate }: Ask): boolean =>
  gate !== null &&
  list.some(
    ({ state, answer }) =>
      state === 'failed' &&
      answer.kind === 'gate' &&
      answer.decision === 'approve' &&
      gateTask(answer) === gateTask(gate) &&
      answer.head !== gate.head,
  );

// The presses of this view, the last one on each ask.
const usePresses = () => {
  const [presses, setPresses] = useState<ReadonlyMap<string, Press>>(new Map());
  const note = (asks: readonly Ask[], press: Omit<Press, 'ask'>): void =>
    setPresses((before) => new Map([...before, ...asks.map((ask): [string, Press] => [ask.key, { ...press, ask }])]));
  return { presses, note };
};

/** The owner's answers as the server has them, by ask, and what this view gave: `give` says whether none was refused. */
export const useSentAnswers = (client: Api) => {
  const { list, ...held } = useHeldAnswers(client);
  const { presses, note } = usePresses();
  const sentOf = (ask: Ask): Sent | undefined => {
    const press = presses.get(ask.key);
    const sent = press === undefined ? undefined : sentBy(list, press);
    const own = press !== undefined && !(sent?.state === 'done' && isNewer(ask, press.ask));
    return own ? sent : sentIn(list, ask);
  };
  const give = async (asks: readonly Ask[], choice: Decision | QuestionLetter, now = false): Promise<boolean> => {
    const answer = choice === 'approve' || choice === 'reject' ? choice : 'answer';
    note(asks, { answer, state: 'giving', said: '' });
    try {
      const after = await held.give(
        asks.flatMap((ask) => answerOf(ask, choice) ?? []),
        now,
      );
      note(asks, { answer, state: 'there', said: '' });
      return asks.every((ask) => sentIn(after, ask)?.state !== 'failed');
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (!(error instanceof Refused)) reportError(error);
      note(asks, { answer, state: 'failed', said: errorText(error) });
      return false;
    }
  };
  return {
    sentOf,
    give,
    takeBack: held.takeBack,
    /** Whether an ask is answered, though it can still be taken back. */
    isDone: (ask: Ask): boolean => ['held', 'sending', 'done'].includes(sentOf(ask)?.state ?? ''),
    isPassedOver: (ask: Ask): boolean => isPassedOver(list, ask),
  };
};
export type Answers = ReturnType<typeof useSentAnswers>;

/** An ask as it shows: `gone` once a read no longer holds it, though it keeps its place. */
export interface Shown {
  ask: Ask;
  gone: boolean;
}

/** Whether an ask still takes an answer. */
export const takes = ({ ask, gone }: Shown, { sentOf }: Answers): boolean =>
  !gone && ['failed', undefined].includes(sentOf(ask)?.state);
