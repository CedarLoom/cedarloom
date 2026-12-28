// cedarloom start: starts the watcher.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { useListedInstall, VERSION, watcher } from '../plugin.mts';

export function start(debug: boolean) {
  const args = ['start', ...(debug ? ['--debug'] : [])];
  let s = watcher(...args);
  // An update leaves the watcher of the version before running while the new one refuses the user config.
  if (typeof s['other'] === 'string') {
    console.log(`the watcher ${s['other']} still runs; ${VERSION} replaces it`);
    if (!endAfterPoll('update')) throw new Error('cedarloom stop ended the watcher meanwhile: not started');
    s = watcher(...args);
  }
  // Under a user service, its file; without one, the supervisor's process.
  console.log(`watcher started, ${typeof s['service'] === 'string' ? `service ${s['service']}` : `process ${String(s['pid'])}`}, log ${String(s['log'])}`);
  if (typeof s['note'] === 'string') console.log(s['note']);
  if (typeof s['warning'] === 'string') console.error(s['warning']);
}

// Ends the watcher alone, recording reason (next: what it says comes after), so the caller can start one, and waits, however long, for the step it runs; false where `cedarloom stop` ended it,
// meanwhile or since the caller read it running.
export function endAfterPoll(reason: 'update' | 'restart', next = 'it starts again after that. Its workers keep running; cedarloom stop keeps it stopped.'): boolean {
  const exitCode = process.exitCode;
  const prev = process.env['CEDARLOOM_END_REASON'];
  process.env['CEDARLOOM_END_REASON'] = reason;
  let ending: boolean;
  try {
    ending = watcher<{ watcher: string }>('end').watcher === 'ending';
  } finally {
    if (prev === undefined) delete process.env['CEDARLOOM_END_REASON'];
    else process.env['CEDARLOOM_END_REASON'] = prev;
  }
  // `end` exits 1 while the step runs, which is no failure of this wait.
  process.exitCode = exitCode;
  if (ending) console.log(`waiting for the watcher to end the step it runs; ${next}`);
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let status = watcher('status');
  while (ending && status['running'] === true) {
    Atomics.wait(pause, 0, 0, 2000);
    status = watcher('status');
  }
  return !/\bended: planned \(stop\)/.test(String(status['ended']));
}

export default command({
  help: { order: 10, text: `  start [--debug]                  start the watcher, with --debug at log level debug` },
  parse: (args) => ({ name: 'start', debug: scan(args, { debug: {} }, 'start [--debug]').has('debug') }),
  run(c) { useListedInstall(); start(c.debug); },
});
