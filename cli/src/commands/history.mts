// cedarloom history: what was done and what happened, newest first.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 380, text: `  history [--json] [--since <t>] [--repo <owner/repo>]
                                   what was done and what happened, newest first: your write commands (actor cli, or app) with a config write's
                                   key and values before and after, the watcher's task events and the defaults it took (--since: m, h, d or a date)` },
  // The plugin's packages/watcher/src/history.mts checks the --since and --repo values.
  parse: (args) => ({ name: 'history', args: scan(args, { json: {}, since: { value: 'text' }, repo: { value: 'text' } }, 'history [--json] [--since <number>m|h|d or a date] [--repo <owner/repo>]').forwarded() }),
  run(c) { process.stdout.write(outputOf(pluginScript('packages/watcher/src/history.mts'), c.args, 'the watcher\'s history failed')); },
});
