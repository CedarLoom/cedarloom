// cedarloom tasks: the watcher's task records, with --json with their cost, or with --breakdown where their tokens went.
import { printableJson } from '@cedarloom/shared/child';
import { pickFields } from '@cedarloom/shared/task-fields';
import { FILTER_NAMES } from '@cedarloom/shared/task-filters';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';
import { withCosts } from '../task-costs.mts';

export default command({
  help: { order: 360, text: `  tasks [--breakdown] [--json [--local] [--fields <names>]] [--since <t>] [--repo <owner/repo>]... [--search <text>] [--<filter> <value>]...
                                   the watcher's task records, from queue or claim to merge: each phase's time, rounds and tokens, score and phase shares (--since: m, h, d or a date);
                                   filters: --created-by (team, outside, bots, unknown or a login), --status, --model, --built-by, --work-done, --problem, --agent, --risk, --priority, --flow;
                                   --breakdown: tokens per flow, step and reviewer, the rework each step caused and what followed the merges;
                                   --local: the costs worked out before, with those of new jobs worked out in the background;
                                   --fields: only these fields of each record, comma-separated, as issue,jobs.kind` },
  // The plugin's scripts check the values.
  parse(args) {
    const usage = 'tasks [--breakdown] [--json [--local] [--fields <name>,...]] [--since <number>m|h|d or a date] [--repo <owner/repo>]... [--search <text>] [--created-by|--status|--model|--built-by|--work-done|--problem|--agent|--risk|--priority|--flow <value>]...';
    const s = scan(args, { breakdown: {}, json: { multiple: true }, local: {}, fields: { value: 'plain' }, since: { value: 'text', multiple: true }, repo: { value: 'text', multiple: true }, search: { value: 'text' }, ...Object.fromEntries(FILTER_NAMES.map((name) => [name, { value: 'text' } as const])) }, usage);
    if ((s.has('local') || s.has('fields')) && (s.has('breakdown') || !s.has('json'))) throw new Usage(usage);
    return { name: 'tasks', breakdown: s.has('breakdown'), local: s.has('local'), fields: s.one('fields')?.split(',') ?? null, args: s.forwarded(['breakdown', 'local', 'fields'], true) };
  },
  run(c) {
    const out = outputOf(pluginScript(`packages/watcher/src/${c.breakdown ? 'breakdown' : 'tasks'}.mts`), c.args, 'the watcher\'s tasks failed');
    if (c.breakdown || !c.args.includes('--json')) return void process.stdout.write(out);
    const tasks = withCosts(JSON.parse(out), c.local);
    // On one line: the indentation of thousands of records is more than half of what they print.
    process.stdout.write(`${c.fields ? printableJson(pickFields(tasks, c.fields)) : printableJson(tasks, 2)}\n`);
  },
});
