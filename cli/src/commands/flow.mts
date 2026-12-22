// cedarloom flow: the flow templates.
import { resolve } from 'node:path';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const FLOW_USAGE = 'flow list|catalog [--json], flow show|resolve <id> [--json], flow validate|preview <file|-> [--scope user|project] [--json], flow save <file|-> --expect <planHash|none> [--scope user|project] [--json] or flow delete <id> --expect <planHash> [--scope user|project] [--json]';
// A flow template id, as the plugin's packages/config/src/flow.mts checks it: a builtin/ one is refused there, as read-only.
const TEMPLATE_ID = /^(?:builtin\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
// flow's arguments, forwarded to the plugin's packages/flow/src/flows.mts, which checks the ids, files and templates: a file as an absolute path.
function flowArgs(args: string[]): Flow {
  const [sub = '', ...rest] = args;
  const s = scan(rest, { json: {}, scope: { value: 'plain' }, expect: { value: 'plain' } }, FLOW_USAGE, { max: 1, dash: sub === 'validate' || sub === 'preview' || sub === 'save' });
  const positional = s.positionals, options = s.forwarded(['json']), json = s.has('json');
  const named = (o: string) => options.includes(o);
  const ok = sub === 'list' || sub === 'catalog' ? !positional.length && !options.length
    : sub === 'show' || sub === 'resolve' ? positional.length === 1 && !options.length
    : sub === 'validate' || sub === 'preview' ? positional.length === 1 && !named('--expect')
    : sub === 'save' ? positional.length === 1 && named('--expect')
    : sub === 'delete' ? positional.length === 1 && TEMPLATE_ID.test(positional[0] ?? '') && named('--expect')
    : false;
  if (!ok) throw new Usage(FLOW_USAGE);
  const target = positional.map((p) => (sub === 'show' || sub === 'resolve' || sub === 'delete' || p === '-' ? p : resolve(p)));
  return { name: 'flow', args: [sub, ...target, ...options, ...(json ? ['--json'] : [])] };
}

const scopeOf = (args: string[]) => (args.includes('--scope') ? args[args.indexOf('--scope') + 1] : undefined) ?? 'user';

type Flow = { name: 'flow'; args: string[] };
export default command({
  help: { order: 530, text: `  flow list [--json]               list the flow templates: builtin, user and project, each with its planHash or why it is invalid
  flow catalog [--json]            list what template steps can name: skills that resolve, static scripts, model roles, instruction files and variables
  flow show <id> [--json]          print a flow template: its steps and transitions, and the extension checks at the flow points
  flow validate <file|-> [--scope user|project] [--json]
                                   check a flow template file (or stdin for -) for the user or project folder (project by default)
  flow resolve <id> [--json]       print the skill each skill or merge step of a flow template resolves to, and each instruction step's file
  flow preview <file|-> [--scope user|project] [--json]
                                   compare a flow template file (or stdin for -) with the saved template of its id: planHash and steps changed
  flow save <file|-> --expect <planHash|none> [--scope user|project] [--json]
                                   save a flow template to the user or project folder while the saved one has the expected planHash
  flow delete <id> --expect <planHash> [--scope user|project] [--json]
                                   delete a flow template from the user or project folder while it has the expected planHash` },
  helps: true,
  parse: flowArgs,
  run(c) { forward(pluginScript('packages/flow/src/flows.mts'), c.args); },
  action({ args }) {
    const [verb, id = ''] = args;
    return verb === 'save' || verb === 'delete' ? { command: `flow ${verb}`, target: verb === 'delete' ? id : `${scopeOf(args)} flow` } : undefined;
  },
});
