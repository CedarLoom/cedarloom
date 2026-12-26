// cedarloom restart: ends the watcher alone and starts it again; its workers keep running.
import { tmpdir } from 'node:os';
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { loaderPath, useListedInstall, userFile, watcher } from '../plugin.mts';
import { run } from '../process.mts';
import { endAfterPoll, start } from './start.mts';

function restart(debug: boolean) {
  if (watcher('status')['running'] !== true) console.log('no watcher runs: starting one');
  else {
    // Read before the watcher ends: a config the loader refuses would leave none running.
    const check = run(process.execPath, [loaderPath(), '--json'], { cwd: tmpdir() });
    if (check.status !== 0) throw new Error(`the watcher is not restarted and runs on: the user config is refused\n${check.stderr.trim()}\nFix ${userFile()}, then run cedarloom restart`);
    if (!endAfterPoll('restart')) throw new Error('cedarloom stop ended the watcher meanwhile: not started');
  }
  start(debug);
}

export default command({
  help: { order: 15, text: `  restart [--debug]                end the watcher and start it again, or start one where none runs; its workers keep running` },
  parse: (args) => ({ name: 'restart', debug: scan(args, { debug: {} }, 'restart [--debug]').has('debug') }),
  run(c) { useListedInstall(); restart(c.debug); },
});
