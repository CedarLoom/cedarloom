// cedarloom choices: the defaults the watcher took in place of asking.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 370, text: `  choices [--since <t>] [--json]   the defaults the watcher took in place of asking you, newest first: when, the task, why, the level that
                                   took it and the loosest that still asks, the choice, its comment and risk class (--since: m, h, d or a date)` },
  // The plugin's script checks the --since value.
  parse: (args) => ({ name: 'choices', args: scan(args, { json: { multiple: true }, since: { value: 'text', multiple: true } }, 'choices [--json] [--since <number>m|h|d or a date]').forwarded() }),
  run(c) { process.stdout.write(outputOf(pluginScript('packages/watcher/src/choices.mts'), c.args, 'the watcher\'s choices failed')); },
});
