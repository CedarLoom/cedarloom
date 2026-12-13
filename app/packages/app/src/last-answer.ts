import type { Refusal } from '@cedarloom/core';
import type { Opened } from '@cedarloom/use-cases';

/** An answer; one from memory has its age in whole seconds, and the refusal of the read after it when that one failed. */
export interface Kept<T> {
  answer: Opened<T>;
  age: number | null;
  failure: Refusal | null;
}

/**
 * A slow read that answers at once with its last answer while a fresh read runs, one at a time; only the first request
 * waits for its read. `now` is a monotonic clock in milliseconds.
 */
export const lastAnswer = <T>(read: () => Promise<Opened<T>>, now: () => number): (() => Promise<Kept<T>>) => {
  let last: { value: T; at: number } | undefined;
  let failure: Refusal | null = null;
  // The error of a read that threw while the last answer stood in for it, for the next request to throw; a fresh read
  // starts first.
  let thrown: { error: unknown } | undefined;
  let running: Promise<Opened<T>> | undefined;
  const fresh = (): Promise<Opened<T>> =>
    (running ??= read()
      .then((done) => {
        if (done.ok) {
          last = { value: done.value, at: now() };
          failure = null;
        } else failure = done.refusal;
        return done;
      })
      .finally(() => {
        running = undefined;
      }));
  return async () => {
    const reading = fresh();
    if (last === undefined) return { answer: await reading, age: null, failure: null };
    reading.catch((error: unknown) => {
      failure = { code: 'api.internal', params: {} };
      thrown = { error };
    });
    // The server's error handler logs it, which the refusal api.internal points to.
    if (thrown !== undefined) {
      const { error } = thrown;
      thrown = undefined;
      throw error;
    }
    return { answer: { ok: true, value: last.value }, age: Math.floor((now() - last.at) / 1000), failure };
  };
};
