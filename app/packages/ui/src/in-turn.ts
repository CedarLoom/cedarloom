const last = new Map<string, Promise<void>>();

/** Runs `task` once every earlier task of `key` settled, so writes that answer one cached read land in the order they ran. */
export const inTurn = <T>(key: string, task: () => Promise<T>): Promise<T> => {
  const previous = last.get(key) ?? Promise.resolve();
  const run = previous.then(task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  last.set(key, settled);
  void settled.then(() => {
    if (last.get(key) === settled) last.delete(key);
  });
  return run;
};

/** Runs `run` for each item after the one before, as each starts from what the last one left. */
export const inOrder = async <T>(items: readonly T[], run: (item: T) => Promise<unknown>): Promise<void> => {
  // oxlint-disable-next-line no-await-in-loop -- one after the other
  for (const item of items) await run(item);
};

/** Runs each step after the one before and drops it once done, so a retry after a refusal starts at the first one left. */
export const drain = async (steps: (() => Promise<unknown>)[]): Promise<void> => {
  for (let step = steps[0]; step !== undefined; step = steps[0]) {
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    await step();
    steps.shift();
  }
};
