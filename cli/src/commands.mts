// The commands, each a file of commands/, their usage text and the parse of a command line into one of them.
import { Usage } from './arguments.mts';
import { command, type CommandModule } from './command.mts';
import { filesIn, loadFrom } from './folder.mts';
import { agentLine, VERSION } from './plugin.mts';

const FOLDER = new URL('./commands/', import.meta.url);
const load = (file: string) => loadFrom<CommandModule<unknown>>(FOLDER, file);

// Each command's lines of the usage text, in their order.
const helpTexts = async () => (await Promise.all([...filesIn(FOLDER).values()].map(load))).flatMap((m) => m.help ?? []).sort((a, b) => a.order - b.order).map((h) => h.text);
export const usageText = async () => ['usage: cedarloom <command>', '', ...await helpTexts(), '  --help [--all]                   the daily commands, with --all every command', '  --version'].join('\n');
// The daily commands by task, for one screen: at most 24 lines of 80 columns.
const DAILY = `usage: cedarloom <command>

Set up      setup                      set up this machine and a repository
            watch add <owner/repo>     have the watcher watch a repository
            mode <owner/repo> <mode>   what it may do there, from off to build
            doctor                     check the installation
            update                     update the plugin and this command
Watcher     start | stop               start it, or stop it and its workers
            status                     whether it runs and what it does
            logs -f                    follow its log
Look        overview                   health, work, pull requests, next starts
            todo                       the steps only you can take
            task <task>                one task in full
            pr                         your open pull requests
Start work  ready <task>               mark an issue ready to start
            queue                      what starts next
Step in     answer <task> <letter>     answer a question
            tell <task> "<note>"       give the running worker a note
            take <task>                take the work over, until handback <task>
            retry <task>               start a failed task again
            cancel <task>              end a task's job

<task>: owner/repo#n, or KEY-n of a mapped tracker
cedarloom <command> --help explains one, cedarloom --help --all lists them all`;
// The lines that name the command first, such as those of stop | status for stop, and where all the others are; that alone for no command.
export async function helpOf(first: string): Promise<string> {
  const own = filesIn(FOLDER).has(first) ? (await helpTexts()).filter((text) => [...text.matchAll(/^ {2}([a-z-]+(?: \| [a-z-]+)*)/gm)].some(([, names = '']) => names.split(' | ').includes(first))) : [];
  return [...(own.length ? ['usage: cedarloom <command>', '', ...own, ''] : []), 'cedarloom --help --all lists every command'].join('\n');
}

const HELP = command({
  parse: (args) => ({ name: 'help', all: args.includes('--all') }),
  async run(c) { console.log(c.all ? `${await usageText()}\n\n${agentLine()}` : DAILY); },
});
const helpFor = (first: string) => command({ parse: () => ({ name: `${first} help` }), async run() { console.log(await helpOf(first)); } });
const VERSION_ONLY = command({ parse: () => ({ name: 'version' }), run() { console.log(VERSION); } });
// The arguments before a --, after which none is an option.
const beforeEnd = (args: string[]) => (args.includes('--') ? args.slice(0, args.indexOf('--')) : args);
const optionsIn = (text: string): string[] => text.match(/(?<![\w-])--?[a-zA-Z][\w-]*/g) ?? [];
// The refusal of a command that checks its arguments by hand, with the option its help does not know.
async function named(e: unknown, first: string, args: string[]): Promise<unknown> {
  if (!(e instanceof Usage)) return e;
  const known = new Set(optionsIn(await helpOf(first)));
  const wrong = beforeEnd(args).filter((a) => a.startsWith('--')).flatMap((a) => optionsIn(a).slice(0, 1)).find((o) => !known.has(o));
  return wrong && !optionsIn(e.message).includes(wrong) ? new Usage(`not an option here: ${wrong}; ${e.message}`) : e;
}
// The command an argument list names, with its arguments checked; throws Usage. A help option runs nothing but the help.
export async function parse(argv: string[]): Promise<{ module: CommandModule<unknown>; command: unknown }> {
  const [first = '', ...args] = argv;
  const found = (module: CommandModule<unknown>) => ({ module, command: module.parse(args) });
  if (['--help', '-h', 'help'].includes(first)) return found(HELP);
  if (['--version', '-v'].includes(first)) return found(VERSION_ONLY);
  const file = filesIn(FOLDER).get(first);
  if (!file) throw new Usage(first ? `unknown command: ${first}` : 'no command');
  if (beforeEnd(args).some((a) => a === '--help' || a === '-h')) return found(helpFor(first));
  const module = await load(file);
  try { return found(module); } catch (e) { throw await named(e, first, args); }
}
