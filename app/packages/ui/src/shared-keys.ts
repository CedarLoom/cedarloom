const STORED = 'cedarloom.shared';

type Keys = readonly { key: string }[];

// What the browser kept may be of anything: only lists of keys by repository are taken.
const held = (): Record<string, string[]> => {
  const found: unknown = JSON.parse(localStorage.getItem(STORED) ?? '{}');
  if (typeof found !== 'object' || found === null) return {};
  return Object.fromEntries(
    Object.entries(found).flatMap(([repo, keys]) => (Array.isArray(keys) ? [[repo, keys.map(String)]] : [])),
  );
};

// A browser that refuses storage only leaves the user's own value beside the equal one of the file.
const change = (repo: string, next: (keys: string[]) => string[]): void => {
  try {
    const all = held();
    localStorage.setItem(STORED, JSON.stringify({ ...all, [repo]: next(all[repo] ?? []) }));
  } catch (error) {
    reportError(error);
  }
};

/** The settings of `repo` this browser shared, whose own values go once cedarloom.json holds them for everyone. */
export const sharedKeys = (repo: string): string[] => {
  try {
    return held()[repo] ?? [];
  } catch (error) {
    reportError(error);
    return [];
  }
};

/** Keeps that the settings `own` of `repo` were shared. */
export const keepShared = (repo: string, own: Keys): void =>
  change(repo, (keys) => [...new Set([...keys, ...own.map(({ key }) => key)])]);

/** Forgets the settings `own` of `repo`, as their share is taken back or done. */
export const forgetShared = (repo: string, own: Keys): void =>
  change(repo, (keys) => keys.filter((one) => !own.some(({ key }) => key === one)));
