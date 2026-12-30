// cedarloom history: what was done and what happened, newest first.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 380, text: `  history [--json] [--since <t>] [--repo <owner/repo>] [--actor <actor>] [--task <owner/repo#n>]
                                   what was done and what happened, newest first: write commands (actor cli, app, telegram, discord, slack or agent) with a config write's
                                   key and values before and after, the watcher's task events and the defaults it took, the guard's refusals and
                                   the decisions of runs (--since: m, h, d or a date; --actor: cli, app, telegram, discord, slack, agent, watcher or owner; --task: an
                                   issue or pull request)` },
  // The plugin's packages/watcher/src/history.mts checks the --since, --repo, --actor and --task values.
  parse: (args) => ({ name: 'history', args: scan(args, { json: {}, since: { value: 'text' }, repo: { value: 'text' }, actor: { value: 'text' }, task: { value: 'text' } }, 'history [--json] [--since <number>m|h|d or a date] [--repo <owner/repo>] [--actor cli|app|telegram|discord|slack|agent|watcher|owner] [--task <owner/repo#n>]').forwarded() }),
  run(c) { process.stdout.write(outputOf(pluginScript('packages/watcher/src/history.mts'), c.args, 'the watcher\'s history failed')); },
});
