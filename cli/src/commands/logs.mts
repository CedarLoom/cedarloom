// cedarloom logs: the watcher's log, as text or JSON.
import { existsSync } from 'node:fs';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript, watcher } from '../plugin.mts';
import { run } from '../process.mts';
import { printable } from '../values.mts';

// The watcher's log, at the path its status names, through tail.
// shortcut: a signal to this process alone (not Ctrl-C, which reaches the group) leaves tail -f running; follow in Node if that bites.
function logs(follow: boolean, lines: number) {
  const file = String(watcher('status')['log']);
  if (!existsSync(file)) return console.log(`no watcher log yet: ${file}`);
  const out = run('tail', ['-n', String(lines), ...(follow ? ['-f'] : []), file], { stdio: 'inherit' });
  // SIGPIPE: the reader, such as head, closed the pipe.
  if (out.status !== 0 && out.signal !== 'SIGPIPE') throw new Error(out.stderr || `tail ${file} failed`);
}

// The log's lines as the watcher script reads them: the plugin's packages/shared/src/log.mts logLines; the CLI imports no plugin code.
type Read = { lines: { time: string; level: string; text: string }[] };
const read = (args: string[]) => JSON.parse(outputOf(pluginScript('packages/watcher/src/cedarloom.mts'), ['logs', ...args], 'the watcher\'s logs failed')) as Read;

const LOGS_USAGE = 'logs --json [--since <t>] [--level <level>] [-n <lines>]';

// The logs arguments; the plugin's watcher script checks the --since and --level values.
function logsArgs(argv: string[]): Logs {
  const usage = `logs [-f] [-n <lines>] | logs [--since <t>] [--level <level>] [-n <lines>] | ${LOGS_USAGE}`;
  const s = scan(argv, { f: { short: true, multiple: true }, n: { short: true, value: 'plain', multiple: true }, json: {}, since: { value: 'plain', multiple: true }, level: { value: 'plain', multiple: true } }, usage);
  const lines = s.one('n') ?? '50', args = s.forwarded(['f', 'n', 'json']);
  if (!/^\d+$/.test(lines)) throw new Usage(usage);
  if (s.has('json') && !s.has('f')) return { name: 'logs json', args: [...args, '-n', lines] };
  if (s.has('json') || (args.length && s.has('f'))) throw new Usage(usage);
  if (args.length) return { name: 'logs filtered', args: [...args, '-n', lines] };
  return { name: 'logs', follow: s.has('f'), lines: Number(lines) };
}

type Logs = { name: 'logs'; follow: boolean; lines: number } | { name: 'logs filtered' | 'logs json'; args: string[] };
export default command({
  help: { order: 40, text: `  logs [-f] [-n <lines>]           the last lines of the watcher's log (50), -f to follow it
  logs [--since <t>] [--level <level>] [-n <lines>]
                                   the last of those lines since a time (m, h, d or a date), at a level and those above it
  logs --json [--since <t>] [--level <level>] [-n <lines>]
                                   those lines as JSON, each with its time, level, task or repository and a held start's reason
                                   class` },
  parse: logsArgs,
  run(c) {
    if (c.name === 'logs') return logs(c.follow, c.lines);
    const out = read(c.args);
    if (c.name === 'logs json') return console.log(JSON.stringify(out, null, 2));
    for (const l of out.lines) console.log(printable(`${l.time} ${l.level} ${l.text}`));
  },
});
