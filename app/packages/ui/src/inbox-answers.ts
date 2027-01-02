import { answerId, type OwnerAnswer, TITLE_LENGTH, type PlanAnswer, type QuestionLetter } from '@cedarloom/core';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { Api } from './api.ts';
import { type HeldAnswer, refusedText, useHeldAnswers } from './held-answers.ts';
import type { Ask } from './inbox-asks.ts';
import { type Decision, gateAnswer } from './inbox-gates.tsx';
import { gateTask } from './open-gates.ts';
import { questionAnswer } from './owner-steps.tsx';
import { errorText, Refused } from './request.ts';

/**
 * The owner's answer to an ask: given to the server, held there or kept in this browser, on its way, refused or not used
 * with why, or taken with what cedarloom said.
 */
export interface Sent {
  state: 'giving' | 'held' | 'kept' | 'sending' | 'done' | 'failed';
  answer: Decision | PlanAnswer['choice'] | 'answer';
  said: string;
  /** The server's refusal of a failed one, where it gave it. */
  refusal?: HeldAnswer['refusal'];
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
  if (step?.kind === 'plan') {
    return step.textHash === undefined ? null : answerId({ kind: 'plan', target: step.target, head: step.textHash });
  }
  return step?.question === undefined
    ? null
    : answerId({ kind: 'question', target: step.target, question: step.question.id });
};

const wordOf = (answer: OwnerAnswer): Sent['answer'] => {
  if (answer.kind === 'gate') return answer.decision;
  return answer.kind === 'plan' ? answer.choice : 'answer';
};

const sentIn = (list: readonly HeldAnswer[], ask: Ask): Sent | undefined => {
  const id = idOf(ask);
  const held = list.find((one) => one.id === id);
  if (held === undefined) return undefined;
  const { state } = held;
  return {
    state: state === 'commit' || state === 'risk' || state === 'text' || state === 'closed' ? 'failed' : state,
    answer: wordOf(held.answer),
    said: refusedText(held) ?? held.said,
    refusal: held.refusal,
    id,
    ask,
  };
};

/** A decision on a gate, a letter of a question or a choice on a plan, with the words of a change. */
export type Choice = Decision | QuestionLetter | Pick<PlanAnswer, 'choice' | 'words'>;

const answerWord = (choice: Choice): Sent['answer'] => {
  if (typeof choice === 'object') return choice.choice;
  return choice === 'approve' || choice === 'reject' ? choice : 'answer';
};

/** What the owner answers to an ask with `answer`; null for an ask that takes no such answer. */
const answerOf = ({ gate, step, title }: Ask, answer: Choice): OwnerAnswer | null => {
  if (typeof answer === 'object') {
    if (step?.textHash === undefined) return null;
    const { target, textHash: head } = step;
    return { kind: 'plan', target, head, ...answer, title: title.slice(0, TITLE_LENGTH) };
  }
  if (answer === 'approve' || answer === 'reject') return gate && gateAnswer(gate, answer, title);
  return step?.question === undefined ? null : questionAnswer(step.target, step.question.id, answer, title);
};

// Where the press `press` on an ask stands.
const sentBy = (list: readonly HeldAnswer[], { state, ask, answer, said }: Press): Sent | undefined =>
  state === 'there' ? sentIn(list, ask) : { state, answer, said, id: null, ask };

// Whether `ask` holds a question or a plan's text that came after the one of `before`.
const isNewer = ({ step }: Ask, before: Ask): boolean =>
  (step?.question !== undefined && step.question.id !== before.step?.question?.id) ||
  (step?.textHash !== undefined && step.textHash !== before.step?.textHash);

// Whether an approval of the ask's pull request, or an answer to its plan, did not count at another commit or text than
// the ask's.
const isPassedOver = (list: readonly HeldAnswer[], { gate, step }: Ask): boolean =>
  list.some((one) => {
    if (refusedText(one) === null) return false;
    const { answer } = one;
    if (answer.kind === 'plan') {
      return step?.textHash !== undefined && answer.target === step.target && answer.head !== step.textHash;
    }
    return (
      gate !== null &&
      answer.kind === 'gate' &&
      answer.decision === 'approve' &&
      gateTask(answer) === gateTask(gate) &&
      answer.head !== gate.head
    );
  });

// The presses of this view, the last one on each ask.
const usePresses = () => {
  const [presses, setPresses] = useState<ReadonlyMap<string, Press>>(new Map());
  const note = (asks: readonly Ask[], press: Omit<Press, 'ask'>): void =>
    setPresses((before) => new Map([...before, ...asks.map((ask): [string, Press] => [ask.key, { ...press, ask }])]));
  return { presses, note };
};

/** How an answer was given: held by the server, sent at once, or kept in this browser without a connection. */
export type Given = 'held' | 'sent' | 'kept';

/** The owner's answers as they stand, by ask, and what this view gave: `give` says how, null where one was refused. */
export const useSentAnswers = (client: Api) => {
  const { list, ...held } = useHeldAnswers(client);
  const { presses, note } = usePresses();
  // A mutation, so the status line counts the answers on their way; not `useRequest`, which keeps the list it gives.
  const { mutateAsync: post } = useMutation({
    mutationFn: ({ answers, now }: { answers: OwnerAnswer[]; now: boolean }) => held.give(answers, now),
    networkMode: 'always',
  });
  const sentOf = (ask: Ask): Sent | undefined => {
    const press = presses.get(ask.key);
    const current = sentIn(list, ask);
    if (press === undefined) return current;
    const sent = sentBy(list, press);
    return isNewer(ask, press.ask) && (current !== undefined || sent?.state === 'done') ? current : sent;
  };
  const give = async (asks: readonly Ask[], choice: Choice, now = false): Promise<Given | null> => {
    const answer = answerWord(choice);
    note(asks, { answer, state: 'giving', said: '' });
    try {
      const after = await post({ answers: asks.flatMap((ask) => answerOf(ask, choice) ?? []), now });
      note(asks, { answer, state: 'there', said: '' });
      const states = new Set(asks.map((ask) => sentIn(after, ask)?.state));
      if (states.has('failed')) return null;
      if (states.has('kept')) return 'kept';
      return now ? 'sent' : 'held';
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (!(error instanceof Refused)) reportError(error);
      note(asks, { answer, state: 'failed', said: errorText(error) });
      return null;
    }
  };
  return {
    sentOf,
    give,
    takeBack: held.takeBack,
    /** Whether an ask is answered, though it can still be taken back. */
    isDone: (ask: Ask): boolean => ['held', 'kept', 'sending', 'done'].includes(sentOf(ask)?.state ?? ''),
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
