// A glob matcher for the file lists of the config and the patterns of the guard's rules.
type GlobStep = 'dirs' | 'all' | 'name' | 'one' | { char: string };
// Whether a path matches glob: * any run of characters but /, ** any run, **/ any folders or none, ? one character but /. Linear in the
// path's length, whatever the glob.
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
  return (path: string) => {
    let states = new Set<number>();
    enter(states, 0);
    for (const c of path.split('')) {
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
