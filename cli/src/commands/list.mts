// cedarloom list: the watcher's workers and scheduled runs.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { type Job, row } from '../jobs.mts';
import { watcher } from '../plugin.mts';
import { printable } from '../values.mts';

function list(json: boolean) {
  const jobs = watcher<Job[]>('list');
  if (json) return console.log(JSON.stringify(jobs, null, 2));
  if (!jobs.length) return console.log('no workers');
  for (const j of jobs) {
    console.log(row(j));
    if (j.session?.open) console.log(`  ${printable(j.session.open)}`);
  }
}

export default command({
  help: { order: 50, text: `  list [--json]                    the watcher's workers and scheduled runs, with each running one's usage and cap per metric` },
  parse: (args) => ({ name: 'list', json: scan(args, { json: {} }, 'list [--json]').has('json') }),
  run(c) { list(c.json); },
});
