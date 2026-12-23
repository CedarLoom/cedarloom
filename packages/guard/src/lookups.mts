// The guard's questions to GitHub and to a git remote. guard test asks none: each is noted and throws, which every caller takes as no answer and
// refuses on.
let unasked: string[] | null = null;
/** From here on this process asks nothing; what it would have asked goes into the list this returns. */
export const askNothing = (): string[] => (unasked = []);
export function lookup<T>(what: string, ask: () => T): T {
  if (!unasked) return ask();
  if (!unasked.includes(what)) unasked.push(what);
  throw new Error(`not asked: ${what}`);
}
