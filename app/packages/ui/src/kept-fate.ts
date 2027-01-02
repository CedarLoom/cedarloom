import type { HeldAnswers, OwnerAnswer } from '@cedarloom/core';
import { gateTask, isCritical, type OpenGate } from './open-gates.ts';
import type { KeptAnswer, Unused } from './kept-answers.ts';
import type { Step } from './owner-steps.tsx';

/** What the app reads before a kept answer goes out; `readAt` is null where a read left something out. */
export interface Reads {
  held: HeldAnswers['answers'];
  gates: { open: readonly OpenGate[]; readAt: number | null };
  steps: { open: readonly Step[]; readAt: number | null };
}

type Of<K extends OwnerAnswer['kind']> = Extract<OwnerAnswer, { kind: K }>;
type Fate = 'send' | 'there' | Unused;

// Only a whole read made after the answer was given can say that nothing waits for it; else cedarloom decides.
const missing = (readAt: number | null, { press }: KeptAnswer): Fate =>
  readAt !== null && readAt >= press ? 'closed' : 'send';

const choiceOf = (answer: OwnerAnswer): string => {
  if (answer.kind === 'gate') return answer.decision;
  return answer.kind === 'question' ? answer.letter : `${answer.choice} ${answer.words ?? ''}`;
};

// What the server has says of an answer to the same, null where it may still go out.
const onServer = ({ id, answer }: KeptAnswer, held: Reads['held']): Fate | null => {
  const there = held.find((one) => one.id === id);
  if (there?.state !== 'sending' && there?.state !== 'done') return null;
  return choiceOf(there.answer) === choiceOf(answer) ? 'there' : 'closed';
};

const ofGate = (kept: KeptAnswer, answer: Of<'gate'>, { open, readAt }: Reads['gates']): Fate => {
  const task = gateTask(answer).toLowerCase();
  const gate = open.find((one) => gateTask(one).toLowerCase() === task);
  if (gate === undefined) return missing(readAt, kept);
  if (gate.head !== answer.head) return 'commit';
  return answer.decision === 'approve' && isCritical(gate.risk) ? 'risk' : 'send';
};

const ofQuestion = (kept: KeptAnswer, answer: Of<'question'>, { open, readAt }: Reads['steps']): Fate =>
  open.some(({ target, question }) => target === answer.target && question?.id === answer.question)
    ? 'send'
    : missing(readAt, kept);

// Not now holds the ticket whatever its text says by now.
const ofPlan = (kept: KeptAnswer, answer: Of<'plan'>, { open, readAt }: Reads['steps']): Fate => {
  const task = answer.target.toLowerCase();
  const step = open.find(({ kind, target }) => kind === 'plan' && target.toLowerCase() === task);
  if (step === undefined) return missing(readAt, kept);
  const changed = step.textHash !== undefined && step.textHash !== answer.head;
  return changed && answer.choice !== 'hold' ? 'text' : 'send';
};

/**
 * What becomes of a kept answer: sent; dropped as the server has it already, from a request whose answer never came; or
 * not used, for an old commit or text, for a change that needs the question of a critical one, or where nothing waits
 * for it.
 */
export const fateOf = (kept: KeptAnswer, { held, gates, steps }: Reads): Fate => {
  const { answer } = kept;
  const there = onServer(kept, held);
  if (there !== null) return there;
  if (answer.kind === 'gate') return ofGate(kept, answer, gates);
  return answer.kind === 'question' ? ofQuestion(kept, answer, steps) : ofPlan(kept, answer, steps);
};
