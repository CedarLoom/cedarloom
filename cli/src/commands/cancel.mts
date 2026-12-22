// cedarloom cancel: ends one task's job.
import { exactly, issueArg } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { wake } from '../wake.mts';

// Ends one task's running or waiting job without stopping other workers, records it in tasks.jsonl, and wakes the watcher.
function cancel(task: string) {
  const out = watcher<{ task: string; job: string; stopped: boolean } | { task: string; run: string; stopped: true }>('cancel', task);
  console.log('run' in out ? `${task}: flow run ${out.run} stopped` : `${task}: job ${out.job} cancelled`);
  wake();
}

export default command({
  help: { order: 100, text: `  cancel <owner/repo#n>            end a task's running or waiting watcher job without stopping the others, else its open flow run` },
  parse(args) { exactly(args, 1, 'cancel'); return { name: 'cancel', task: issueArg(args[0], 'a task') }; },
  run(c) { cancel(c.task); },
  action: (c) => ({ command: c.name, target: c.task }),
});
