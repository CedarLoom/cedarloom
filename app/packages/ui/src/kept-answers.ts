import { answerId, OwnerAnswer } from '@cedarloom/core';
import { useMemo, useSyncExternalStore } from 'react';

const STORED = 'cedarloom.kept-answers';

const STATES = ['kept', 'commit', 'risk', 'closed'] as const;

/**
 * An answer given without a connection: `kept` until it goes out, else why it was not used: its pull request has a new
 * commit, its change became critical, or nothing waits for it any more. `press` is when it was given, the same for a group.
 */
export interface KeptAnswer {
  id: string;
  press: number;
  answer: OwnerAnswer;
  state: (typeof STATES)[number];
}

/** Why a kept answer was not used. */
export type Unused = Exclude<KeptAnswer['state'], 'kept'>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

// What the browser kept may be of anything: only a whole answer is taken.
const keptIn = (value: unknown): KeptAnswer[] => {
  if (!isRecord(value) || typeof value['press'] !== 'number') return [];
  const answer = OwnerAnswer.safeParse(value['answer']);
  const state = STATES.find((one) => one === value['state']);
  return !answer.success || state === undefined
    ? []
    : [{ id: answerId(answer.data), press: value['press'], answer: answer.data, state }];
};

const readFrom = (stored: string | null): KeptAnswer[] => {
  if (stored === null) return [];
  try {
    const found: unknown = JSON.parse(stored);
    return Array.isArray(found) ? found.flatMap(keptIn) : [];
  } catch (error) {
    reportError(error);
    return [];
  }
};

const stored = (): string | null => localStorage.getItem(STORED);

const listeners = new Set<() => void>();
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  // Another tab changed them.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

/** The answers this browser keeps now, also those another tab gave. */
export const keptAnswers = (): KeptAnswer[] => readFrom(stored());

/** Changes the kept answers by `next`, from what the browser holds at that moment. */
export const changeKept = (next: (kept: KeptAnswer[]) => KeptAnswer[]): void => {
  localStorage.setItem(STORED, JSON.stringify(next(keptAnswers())));
  for (const listener of listeners) listener();
};

/** Keeps the answers of one press, each in the place of one given before to the same; throws where the browser refuses. */
export const keepAnswers = (answers: readonly OwnerAnswer[]): void => {
  const press = Date.now();
  const added = answers.map((answer): KeptAnswer => ({ id: answerId(answer), press, answer, state: 'kept' }));
  changeKept((kept) => [...kept.filter(({ id }) => !added.some((one) => one.id === id)), ...added]);
};

/** The kept answers, drawn again at each change of them in any tab. */
export const useKeptAnswers = (): KeptAnswer[] => {
  // A server render has no browser to have kept one.
  const now = useSyncExternalStore(subscribe, stored, () => null);
  return useMemo(() => readFrom(now), [now]);
};
