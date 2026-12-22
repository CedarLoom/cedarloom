// cedarloom run: the watcher's run journal.
import { Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

// run's arguments: show <runId> [--json], list [--since <t>] [--json] or artifact <runId> <artifactId>, forwarded to the plugin's
// packages/watcher/src/run-show.mts, which checks the run id and the time; log <runId> [--step <id>] [--from <byte>] [--json], to packages/watcher/src/log-tail.mts, which checks its flags.
function runArgs(args: string[]): Run {
  const [sub, id, ...rest] = args, usage = 'run show <runId> [--json], run list [--since <t>] [--json], run artifact <runId> <artifactId> or run log <runId> [--step <id>] [--from <byte>] [--json]';
  if (sub === 'list') {
    const json = args.at(-1) === '--json', flags = args.slice(1, json ? -1 : undefined);
    if (flags.length && (flags.length !== 2 || flags[0] !== '--since' || flags[1]?.startsWith('-'))) throw new Usage(usage);
    return { name: 'run', args };
  }
  if (sub === 'artifact' && id && !id.startsWith('-') && rest.length === 1 && !rest[0]?.startsWith('-')) return { name: 'run', args };
  if (sub === 'log' && id && !id.startsWith('-')) return { name: 'run', args };
  if (sub !== 'show' || !id || id.startsWith('-') || rest.length > 1 || (rest.length === 1 && rest[0] !== '--json')) throw new Usage(usage);
  return { name: 'run', args: ['show', id, ...rest] };
}

type Run = { name: 'run'; args: string[] };
export default command({
  help: { order: 550, text: `  run show <runId> [--json]        print a run of the watcher's run journal: its state and, with --json, its events
  run list [--since <t>] [--json]  each open run of the watcher, and each that ended since then (m, h, d or a date), as its state:
                                   task, flow, current step, status, claim, verdicts and gates
  run artifact <runId> <artifactId>
                                   write the bytes of an artifact a run recorded, found by its ID; refused when the file is a link
                                   or changed since
  run log <runId> [--step <id>] [--from <byte>] [--json]
                                   a flow step's worker output from a byte offset, ANSI-stripped and secret-redacted, with the offset
                                   to read next` },
  helps: true,
  parse: runArgs,
  run({ args }) {
    if (args[0] === 'log') forward(pluginScript('packages/watcher/src/log-tail.mts'), args.slice(1));
    else forward(pluginScript('packages/watcher/src/run-show.mts'), args);
  },
});
