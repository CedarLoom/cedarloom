// A glob matcher for the file lists of the config and the patterns of the guard's rules.
type GlobStep = 'dirs' | 'all' | 'name' | 'one' | { char: string };
// A part of a path that may be any text, and one that may be any text without a /, as a shell fills them in.
export const ANY_TEXT = '\u0003', ANY_NAME = '\u0004';
// Whether a path matches glob: * any run of characters but /, ** any run, **/ any folders or none, ? one character but /. Linear in the
// path's length, whatever the glob. With filled, which is told the work of each character, a path with ANY_TEXT or ANY_NAME matches where some text
// in their place does; without it they are characters as any other, as in the name of a file.
export function globMatcher(glob: string) {
  const steps: GlobStep[] = [];
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') { i++; steps.push('dirs'); } else steps.push('all');
    } else steps.push(c === '*' ? 'name' : c === '?' ? 'one' : { char: c });
  }
  const enter = (states: Set<number>, i: number) => {
    for (; ; i++) {
      const id = steps[i] === 'dirs' ? -1 - i : i;
      if (states.has(id)) return;
      states.add(id);
      if (i === steps.length || typeof steps[i] === 'object' || steps[i] === 'one') return;
    }
  };
  // Every state some text leads to, one without a / where name is set. first: it starts a name, where no wildcard of a shell stands for a dot.
  const reached = (states: Set<number>, name: boolean, first: boolean) => {
    const out = new Set<number>(), open = [...states];
    for (const id of open) {
      if (out.has(id)) continue;
      out.add(id);
      const step = steps[id];
      if (step === undefined || (typeof step === 'string' && step !== 'one')) continue;
      // Behind a * the dot may be a later character of the name.
      if (typeof step === 'object' && name && (step.char === '/' || (first && step.char === '.' && states.has(id) && !['name', 'all'].includes(steps[id - 1] as string)))) continue;
      const next = new Set<number>();
      enter(next, id + 1);
      open.push(...next);
    }
    return out;
  };
  return (path: string, filled?: (work: number) => void) => {
    let states = new Set<number>(), before = '/';
    enter(states, 0);
    for (const c of path.split('')) {
      const first = before === '/';
      before = c;
      filled?.(states.size);
      if (filled && (c === ANY_TEXT || c === ANY_NAME)) { states = reached(states, c === ANY_NAME, first); continue; }
      const next = new Set<number>();
      for (const id of states) {
        if (id < 0) { next.add(id); if (c === '/') enter(next, -id); continue; }
        const step = steps[id];
        if (step === undefined) continue;
        if (typeof step === 'object') { if (step.char === c) enter(next, id + 1); }
        else if (step === 'one') { if (c !== '/') enter(next, id + 1); }
        else if (step === 'all' || c !== '/') enter(next, id);
      }
      if (!next.size) return false;
      states = next;
    }
    return states.has(steps.length);
  };
}
