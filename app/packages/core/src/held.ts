import { z } from 'zod';
import { Refusal } from './finding.ts';
import { GateDecision } from './runs.ts';
import { PlanAnswer, QuestionAnswer } from './watcher-control.ts';

/** The longest title an answer carries. */
export const TITLE_LENGTH = 300;
const Title = z.string().max(TITLE_LENGTH);

/** An answer of the owner: to an owner gate at the head they saw, to a question by its id or to a plan at the text they saw, with the title they saw. */
export const OwnerAnswer = z.discriminatedUnion('kind', [
  GateDecision.extend({ kind: z.literal('gate'), title: Title }),
  QuestionAnswer.extend({ kind: z.literal('question'), title: Title }),
  PlanAnswer.safeExtend({ kind: z.literal('plan'), title: Title }),
]);
export type OwnerAnswer = z.infer<typeof OwnerAnswer>;

type Asked =
  | Pick<Extract<OwnerAnswer, { kind: 'gate' }>, 'kind' | 'repo' | 'pr' | 'head'>
  | Pick<Extract<OwnerAnswer, { kind: 'question' }>, 'kind' | 'target' | 'question'>
  | Pick<Extract<OwnerAnswer, { kind: 'plan' }>, 'kind' | 'target' | 'head'>;

/**
 * What names the gate, with its commit, the question or the plan, with its text's hash, an answer goes to: one answer to
 * it is held at a time.
 */
export const answerId = (asked: Asked): string => {
  if (asked.kind === 'gate') return `gate ${asked.repo}#${String(asked.pr)} ${asked.head}`;
  return asked.kind === 'question'
    ? `question ${asked.target} ${asked.question}`
    : `plan ${asked.target} ${asked.head}`;
};

/** Answers of one press; with `now` they go out at once, as an approval that was asked a second time. */
export const AnswersGiven = z.strictObject({ answers: z.array(OwnerAnswer).min(1).max(100), now: z.boolean() });
export type AnswersGiven = z.infer<typeof AnswersGiven>;

/** Which held answers to take back or to send now. */
export const AnswerIds = z.strictObject({ ids: z.array(z.string()).min(1).max(1000) });

/**
 * The answers given since the app started: `held` can be taken back until it leaves in `leavesInMs`; then cedarloom takes it
 * or refuses it, with why. `press` is the same for the answers one press gave, and higher for a later one.
 */
export const HeldAnswers = z.object({
  answers: z.array(
    z.object({
      id: z.string(),
      press: z.int(),
      answer: OwnerAnswer,
      state: z.enum(['held', 'sending', 'done', 'failed']),
      leavesInMs: z.int(),
      said: z.string(),
      refusal: Refusal.nullable(),
    }),
  ),
});
export type HeldAnswers = z.infer<typeof HeldAnswers>;
