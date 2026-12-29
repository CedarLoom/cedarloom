// cedarloom cancel: ends one task's job.
import { entryArg, scan } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { wake } from '../wake.mts';

// Ends one task's running or waiting job without stopping other workers, records it in tasks.jsonl, and wakes the watcher.
// job: only that job of the task, and no flow run in its place.
function cancel(task: string, job?: string) {
  const out = watcher<{ task: string; job: string; stopped: boolean } | { task: string; run: string; stopped: true }>('cancel', task, ...(job === undefined ? [] : ['--job', job]));
  console.log('run' in out ? `${task}: flow run ${out.run} stopped` : `${task}: job ${out.job} cancelled`);
  wake();
}

const CANCEL_USAGE = 'cancel <owner/repo#n|KEY-n> [--job <id>]';
export default command({
  help: { order: 100, text: `  cancel <owner/repo#n|KEY-n> [--job <id>]
                                   end a task's running or waiting watcher job without stopping the others, else its open flow run;
                                   --job ends only the job of that id, as list --json names it, and refuses when the task has it no more` },
  parse(args) {
    const s = scan(args, { job: { value: 'plain' } }, CANCEL_USAGE, { max: 1 }), job = s.one('job');
    return { name: 'cancel', task: entryArg(s.positionals[0], 'a task'), ...(job === undefined ? {} : { job }) };
  },
  run(c: { name: 'cancel'; task: string; job?: string }) { cancel(c.task, c.job); },
  action: (c) => ({ command: c.name, target: c.task }),
});
