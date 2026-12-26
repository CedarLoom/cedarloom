// The commands, each a file of commands/, their usage text and the parse of a command line into one of them.
import { Usage } from './arguments.mts';
import { command, type CommandModule } from './command.mts';
import { filesIn, loadFrom } from './folder.mts';
import { agentLine, VERSION } from './plugin.mts';

const FOLDER = new URL('./commands/', import.meta.url);
const load = (file: string) => loadFrom<CommandModule<unknown>>(FOLDER, file);

// Each command's lines of the usage text, in their order.
const helpTexts = async () => (await Promise.all([...filesIn(FOLDER).values()].map(load))).flatMap((m) => m.help ?? []).sort((a, b) => a.order - b.order).map((h) => h.text);
export const usageText = async () => ['usage: cedarloom <command>', '', ...await helpTexts(), '  --help | --version'].join('\n');
// The lines that name the command first, such as those of stop | status for stop, and where all the others are; that alone for no command.
export async function helpOf(first: string): Promise<string> {
  const own = filesIn(FOLDER).has(first) ? (await helpTexts()).filter((text) => [...text.matchAll(/^ {2}([a-z-]+(?: \| [a-z-]+)*)/gm)].some(([, names = '']) => names.split(' | ').includes(first))) : [];
  return [...(own.length ? ['usage: cedarloom <command>', '', ...own, ''] : []), 'cedarloom --help lists every command'].join('\n');
}

const HELP = command({ parse: () => ({ name: 'help' }), async run() { console.log(`${await usageText()}\n\n${agentLine()}`); } });
const helpFor = (first: string) => command({ parse: () => ({ name: `${first} help` }), async run() { console.log(await helpOf(first)); } });
const VERSION_ONLY = command({ parse: () => ({ name: 'version' }), run() { console.log(VERSION); } });
// The command an argument list names, with its arguments checked; throws Usage.
export async function parse(argv: string[]): Promise<{ module: CommandModule<unknown>; command: unknown }> {
  const [first = '', ...args] = argv;
  const found = (module: CommandModule<unknown>) => ({ module, command: module.parse(args) });
  if (['--help', '-h', 'help'].includes(first)) return found(HELP);
  if (['--version', '-v'].includes(first)) return found(VERSION_ONLY);
  const file = filesIn(FOLDER).get(first);
  if (!file) throw new Usage(first ? `unknown command: ${first}` : 'no command');
  return found(args.length === 1 && ['--help', '-h'].includes(args[0] ?? '') ? helpFor(first) : await load(file));
}
