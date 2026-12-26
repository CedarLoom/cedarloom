// cedarloom logs: the watcher's log, as text or JSON.
import { existsSync } from 'node:fs';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript, watcher } from '../plugin.mts';
import { run } from '../process.mts';

// The watcher's log, at the path its status names, through tail.
// shortcut: a signal to this process alone (not Ctrl-C, which reaches the group) leaves tail -f running; follow in Node if that bites.
function logs(follow: boolean, lines: number) {
  const file = String(watcher('status')['log']);
  if (!existsSync(file)) return console.log(`no watcher log yet: ${file}`);
  const out = run('tail', ['-n', String(lines), ...(follow ? ['-f'] : []), file], { stdio: 'inherit' });
  // SIGPIPE: the reader, such as head, closed the pipe.
  if (out.status !== 0 && out.signal !== 'SIGPIPE') throw new Error(out.stderr || `tail ${file} failed`);
}

const LOGS_USAGE = 'logs --json [--since <t>] [--level <level>] [-n <lines>]';

// The logs arguments; the plugin's watcher script checks the --since and --level values.
function logsArgs(argv: string[]): Logs {
  const usage = `logs [-f] [-n <lines>] | ${LOGS_USAGE}`;
  const s = scan(argv, { f: { short: true, multiple: true }, n: { short: true, value: 'plain', multiple: true }, json: {}, since: { value: 'plain', multiple: true }, level: { value: 'plain', multiple: true } }, usage);
  const lines = s.one('n') ?? '50', args = s.forwarded(['f', 'n', 'json']);
  if (!/^\d+$/.test(lines)) throw new Usage(usage);
  if (s.has('json') && !s.has('f')) return { name: 'logs json', args: [...args, '-n', lines] };
  if (s.has('json') || args.length) throw new Usage(usage);
  return { name: 'logs', follow: s.has('f'), lines: Number(lines) };
}

type Logs = { name: 'logs'; follow: boolean; lines: number } | { name: 'logs json'; args: string[] };
export default command({
  help: { order: 40, text: `  logs [-f] [-n <lines>]           the last lines of the watcher's log (50), -f to follow it
  logs --json [--since <t>] [--level <level>] [-n <lines>]
                                   those lines as JSON, each with its time, level, task or repository and a held start's reason
                                   class (--since: m, h, d or a date); --level keeps that level and those above it` },
  parse: logsArgs,
  run(c) {
    if (c.name === 'logs') return logs(c.follow, c.lines);
    console.log(JSON.stringify(JSON.parse(outputOf(pluginScript('packages/watcher/src/cedarloom.mts'), ['logs', ...c.args], 'the watcher\'s logs failed')), null, 2));
  },
});
