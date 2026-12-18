/** A value with the values it had before (`past`, oldest first) and the ones an undo left (`future`, next first). */
export interface History<T> {
  past: readonly T[];
  present: T;
  future: readonly T[];
}

const LIMIT = 200;

/** A history that starts at `present`. */
export const historyOf = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/** Moves to `next`, keeping the present to undo to and dropping what an undo left to redo. */
export const record = <T>(history: History<T>, next: T): History<T> => ({
  past: [...history.past, history.present].slice(-LIMIT),
  present: next,
  future: [],
});

/** Steps back one change; a history with nothing to undo stays as it is. */
export const undo = <T>(history: History<T>): History<T> => {
  const previous = history.past.at(-1);
  if (previous === undefined) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
};

/** Steps forward one undone change; a history with nothing to redo stays as it is. */
export const redo = <T>(history: History<T>): History<T> => {
  const [next, ...rest] = history.future;
  if (next === undefined) return history;
  return { past: [...history.past, history.present], present: next, future: rest };
};
