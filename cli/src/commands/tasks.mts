// cedarloom tasks: the watcher's task records.
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';
import { recordArgs } from '../record-args.mts';

export default command({
  help: { order: 360, text: `  tasks [--json] [--since <t>]     the watcher's task records, from queue or claim to merge: each phase's time, rounds and tokens, score and phase shares (--since: m, h, d or a date)` },
  parse: (args) => ({ name: 'tasks', args: recordArgs('tasks', args) }),
  run(c) { process.stdout.write(outputOf(pluginScript('packages/watcher/src/tasks.mts'), c.args, 'the watcher\'s tasks failed')); },
});
