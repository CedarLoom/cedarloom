// cedarloom scorer: lists, writes, checks and tries your scorers.
import { scan, type Spec, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const FORMS: Record<string, [usage: string, spec: Spec, names: number]> = {
  list: ['scorer list [--json]', { json: {} }, 0],
  new: ['scorer new <name> [--command]', { command: {} }, 1],
  check: ['scorer check [--json]', { json: {} }, 0],
  try: ['scorer try <name> [--count <n>] [--dry-run] [--json]', { count: { value: 'plain' }, 'dry-run': {}, json: {} }, 1],
};

export default command({
  help: { order: 420, text: `  scorer list [--json]             your scorers, the repository's and the built-in ones
  scorer new <name> [--command]    write an example rubric scorer, or command scorer, in your scorers folder
  scorer check [--json]            every problem of your and the repository's scorer files
  scorer try <name> [--count <n>] [--dry-run] [--json]
                                   grade the last finished tasks (5) by that scorer without saving: the cost first, then how often
                                   it agrees with your own scores` },
  parse(args) {
    const [sub = '', ...rest] = args;
    const form = Object.hasOwn(FORMS, sub) ? FORMS[sub] : undefined;
    const all = Object.values(FORMS).map(([usage]) => usage).join(', ');
    if (!form) throw new Usage(all);
    const [usage, spec, names] = form;
    if (scan(rest, spec, usage, { max: names }).positionals.length !== names) throw new Usage(usage);
    return { name: 'scorer', args };
  },
  action: (c) => (c.args[0] === 'new' ? { command: 'scorer new', target: c.args.slice(1).find((a) => !a.startsWith('-'))! } : undefined),
  run: (c) => forward(pluginScript('packages/monitor/src/scorer.mts'), c.args),
});
