// cedarloom tasks: the watcher's task records, with --json with their cost, or with --breakdown where their tokens went.
import { printableJson } from '@cedarloom/shared/child';
import { FILTER_NAMES } from '@cedarloom/shared/task-filters';
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';
import { withCosts } from '../task-costs.mts';

export default command({
  help: { order: 360, text: `  tasks [--breakdown] [--json] [--since <t>] [--repo <owner/repo>]... [--search <text>] [--<filter> <value>]...
                                   the watcher's task records, from queue or claim to merge: each phase's time, rounds and tokens, score and phase shares (--since: m, h, d or a date);
                                   filters: --created-by (team, outside, bots, unknown or a login), --status, --model, --built-by, --work-done, --problem, --agent, --risk, --priority, --flow;
                                   --breakdown: tokens per flow, step and reviewer, the rework each step caused and what followed the merges` },
  // The plugin's scripts check the values.
  parse(args) {
    const s = scan(args, { breakdown: {}, json: { multiple: true }, since: { value: 'text', multiple: true }, repo: { value: 'text', multiple: true }, search: { value: 'text' }, ...Object.fromEntries(FILTER_NAMES.map((name) => [name, { value: 'text' } as const])) }, 'tasks [--breakdown] [--json] [--since <number>m|h|d or a date] [--repo <owner/repo>]... [--search <text>] [--created-by|--status|--model|--built-by|--work-done|--problem|--agent|--risk|--priority|--flow <value>]...');
    return { name: 'tasks', breakdown: s.has('breakdown'), args: s.forwarded(['breakdown'], true) };
  },
  run(c) {
    const out = outputOf(pluginScript(`packages/watcher/src/${c.breakdown ? 'breakdown' : 'tasks'}.mts`), c.args, 'the watcher\'s tasks failed');
    process.stdout.write(!c.breakdown && c.args.includes('--json') ? `${printableJson(withCosts(JSON.parse(out)), 2)}\n` : out);
  },
});
