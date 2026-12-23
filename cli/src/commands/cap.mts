// cedarloom cap: sets the usage caps of a task.
import { entryArg, exactly, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { type Metrics, NAMES } from '../jobs.mts';
import { watcher } from '../plugin.mts';
import { wake } from '../wake.mts';

// Sets the owner's usage caps of a task through the watcher's cap, which refuses a cap at or under what its job used of a metric, a
// number its stop past another metric's cap or the caps switch leave without effect, and x2 without a cap, and wakes the watcher so
// its next poll enforces it.
function cap(task: string, value: string) {
  const out = watcher<{ task: string; job: string; metrics: Metrics; needsOwner?: string }>('cap', task, value);
  for (const [m, u] of Object.entries(out.metrics)) console.log(`${task}: usage cap of ${NAMES[m] ?? m} ${u.cap === null ? 'unlimited' : u.cap}${u.used === null ? '' : `, ${u.used} used by job ${out.job} at the last poll`}`);
  if (out.needsOwner) console.log(`needs-human: ${out.needsOwner}`);
  wake();
}

export default command({
  help: { order: 70, text: `  cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>
                                   set the usage caps of a task's running job and its next jobs until it merges or closes:
                                   tokens replace each job's tokens cap, x2 doubles each cap (active minutes too),
                                   unlimited removes them` },
  parse(args) {
    exactly(args, 2, 'cap');
    const task = entryArg(args[0], 'a task'), value = args[1] ?? '';
    if (!/^([1-9]\d{0,11}|x2|unlimited)$/.test(value)) throw new Usage(`not tokens, x2 or unlimited: ${value}`);
    return { name: 'cap', task, value };
  },
  run(c) { cap(c.task, c.value); },
  action: (c) => ({ command: c.name, target: c.task }),
});
