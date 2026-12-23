// cedarloom start: starts the watcher.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';

export function start(debug: boolean) {
  const s = watcher('start', ...(debug ? ['--debug'] : []));
  // Under a user service, its file; without one, the supervisor's process.
  console.log(`watcher started, ${typeof s['service'] === 'string' ? `service ${s['service']}` : `process ${String(s['pid'])}`}, log ${String(s['log'])}`);
  if (typeof s['note'] === 'string') console.log(s['note']);
  if (typeof s['warning'] === 'string') console.error(s['warning']);
}

export default command({
  help: { order: 10, text: `  start [--debug]                  start the watcher, with --debug at log level debug` },
  parse: (args) => ({ name: 'start', debug: scan(args, { debug: {} }, 'start [--debug]').has('debug') }),
  run(c) { start(c.debug); },
});
