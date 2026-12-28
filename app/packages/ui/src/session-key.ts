const STORED = 'cedarloom-session';

/** Keeps the key the exchange gave out in the storage of the app's own address, which its tabs share and a reload keeps. */
export const keepKey = (key: string): void => localStorage.setItem(STORED, key);

/** The header with the kept key, read for each request: another tab may have signed in to a restarted app since. */
export const keyHeader = (): Record<string, string> => {
  const key = localStorage.getItem(STORED);
  return key === null ? {} : { 'x-cedarloom-session': key };
};
