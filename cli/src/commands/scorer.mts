// cedarloom scorer: lists, writes, copies, checks and tries your scorers.
import { scan, type Spec, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const FORMS: Record<string, [usage: string, spec: Spec, names: number]> = {
  list: ['scorer list [--json]', { json: {} }, 0],
  new: ['scorer new <name> [--command | --rubric <text> [--partly]]', { command: {}, rubric: { value: 'any' }, partly: {} }, 1],
  copy: ['scorer copy <name>', {}, 1],
  edit: ['scorer edit <name> --rubric <text>', { rubric: { value: 'any' } }, 1],
  reset: ['scorer reset <name>', {}, 1],
  check: ['scorer check [--json]', { json: {} }, 0],
  try: ['scorer try <name> [--repo <owner/repo>] [--count <n>] [--dry-run] [--json]', { repo: { value: 'plain' }, count: { value: 'plain' }, 'dry-run': {}, json: {} }, 1],
};

export default command({
  help: { order: 420, text: `  scorer list [--json]             your scorers, the repository's and the built-in ones
  scorer new <name> [--command | --rubric <text> [--partly]]
                                   write an example rubric scorer or command scorer, or one of your sentence, in your scorers folder
  scorer copy <name>               copy a built-in scorer to your folder, where it replaces it
  scorer edit <name> --rubric <text>  replace the rubric of a scorer of yours
  scorer reset <name>              set your copy of a built-in scorer aside
  scorer check [--json]            every problem of your and the repository's scorer files
  scorer try <name> [--repo <owner/repo>] [--count <n>] [--dry-run] [--json]
                                   grade the last finished tasks (5) by that scorer without saving: the cost first, then how often
                                   it agrees with your own scores` },
  parse(args) {
    const [sub = '', ...rest] = args;
    const form = Object.hasOwn(FORMS, sub) ? FORMS[sub] : undefined;
    const all = Object.values(FORMS).map(([usage]) => usage).join(', ');
    if (!form) throw new Usage(all);
    const [usage, spec, names] = form;
    const s = scan(rest, spec, usage, { max: names });
    if (s.positionals.length !== names) throw new Usage(usage);
    // The name first; a rubric may start with -.
    return { name: 'scorer', args: [sub, ...s.positionals, ...s.forwarded([], true)] };
  },
  action: (c) => (['new', 'copy', 'edit', 'reset'].includes(c.args[0]!) ? { command: `scorer ${c.args[0]}`, target: c.args[1]! } : undefined),
  run: (c) => forward(pluginScript('packages/monitor/src/scorer.mts'), c.args),
});
