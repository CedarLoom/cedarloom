// cedarloom choices: the defaults the watcher took in place of asking, or with --as what another level of autonomy would have done.
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const USAGE = 'choices [--as <level> [--repo <owner/repo>]] [--json] [--since <number>m|h|d or a date]';

export default command({
  help: { order: 370, text: `  choices [--since <t>] [--json]   the defaults the watcher took in place of asking you, newest first: when, the task, why, the level that
                                   took it and the loosest that still asks, the choice, its comment and risk class (--since: m, h, d or a date)
  choices --as <level> [--repo <owner/repo>] [--since <t>] [--json]
                                   the recorded decisions that would have gone differently at that level of autonomy, everywhere or set
                                   for one repository, the last 30 days by default; it changes nothing` },
  // The plugin's scripts check the values.
  parse(args) {
    const s = scan(args, { json: { multiple: true }, since: { value: 'text', multiple: true }, as: { value: 'plain' }, repo: { value: 'plain' } }, USAGE);
    if (s.has('repo') && !s.has('as')) throw new Usage(USAGE);
    return { name: 'choices', script: s.has('as') ? 'packages/watcher/src/replay.mts' : 'packages/watcher/src/choices.mts', args: s.forwarded() };
  },
  run(c) { process.stdout.write(outputOf(pluginScript(c.script), c.args, 'the watcher\'s choices failed')); },
});
