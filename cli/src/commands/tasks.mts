// cedarloom tasks: the watcher's task records, or with --breakdown where their tokens went.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 360, text: `  tasks [--breakdown] [--json] [--since <t>] [--repo <owner/repo>]... [--risk <class>]
                                   the watcher's task records, from queue or claim to merge: each phase's time, rounds and tokens, score and phase shares (--since: m, h, d or a date);
                                   --breakdown: tokens per flow, step and reviewer, the rework each step caused and what followed the merges` },
  // The plugin's scripts check the values.
  parse(args) {
    const s = scan(args, { breakdown: {}, json: { multiple: true }, since: { value: 'text', multiple: true }, repo: { value: 'text', multiple: true }, risk: { value: 'text' } }, 'tasks [--breakdown] [--json] [--since <number>m|h|d or a date] [--repo <owner/repo>]... [--risk routine|elevated|critical]');
    return { name: 'tasks', breakdown: s.has('breakdown'), args: s.forwarded(['breakdown']) };
  },
  run(c) { process.stdout.write(outputOf(pluginScript(`packages/watcher/src/${c.breakdown ? 'breakdown' : 'tasks'}.mts`), c.args, 'the watcher\'s tasks failed')); },
});
