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
