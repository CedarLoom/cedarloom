// The guard's questions to GitHub and to a git remote. guard test asks none: each is noted, and throws, which every caller takes as no answer and
// refuses on, or gets the answer guard test supposes.
let unasked: string[] | null = null;
let suppose: ((what: string) => string) | undefined;
/** From here on this process asks nothing; what it would have asked goes into the list this returns. answer: gives what each question is answered with. */
export function askNothing(answer?: (what: string) => string): string[] {
  suppose = answer;
  return (unasked = []);
}
export function lookup(what: string, ask: () => string): string {
  if (!unasked) return ask();
  if (!unasked.includes(what)) unasked.push(what);
  if (suppose) return suppose(what);
  throw new Error(`not asked: ${what}`);
}
