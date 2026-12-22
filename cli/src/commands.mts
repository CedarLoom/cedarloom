// The commands, each a file of commands/, their usage text and the parse of a command line into one of them.
import { Usage } from './arguments.mts';
import { command, type CommandModule } from './command.mts';
import { filesIn, loadFrom } from './folder.mts';
import { agentLine, VERSION } from './plugin.mts';

const FOLDER = new URL('./commands/', import.meta.url);
const load = (file: string) => loadFrom<CommandModule<unknown>>(FOLDER, file);

// The usage text: each command's lines in their order.
export async function usageText(): Promise<string> {
  const helps = (await Promise.all([...filesIn(FOLDER).values()].map(load))).flatMap((m) => m.help ?? []).sort((a, b) => a.order - b.order);
  return ['usage: cedarloom <command>', '', ...helps.map((h) => h.text), '  --help | --version'].join('\n');
}

const HELP = command({ parse: () => ({ name: 'help' }), async run() { console.log(`${await usageText()}\n\n${agentLine()}`); } });
const VERSION_ONLY = command({ parse: () => ({ name: 'version' }), run() { console.log(VERSION); } });
// The command an argument list names, with its arguments checked; throws Usage.
export async function parse(argv: string[]): Promise<{ module: CommandModule<unknown>; command: unknown }> {
  const [first = '', ...args] = argv;
  const found = (module: CommandModule<unknown>) => ({ module, command: module.parse(args) });
  if (['--help', '-h', 'help'].includes(first)) return found(HELP);
  if (['--version', '-v'].includes(first)) return found(VERSION_ONLY);
  const file = filesIn(FOLDER).get(first);
  if (!file) throw new Usage(first ? `unknown command: ${first}` : 'no command');
  const module = await load(file);
  return found(module.helps && args.length === 1 && ['--help', '-h'].includes(args[0] ?? '') ? HELP : module);
}
