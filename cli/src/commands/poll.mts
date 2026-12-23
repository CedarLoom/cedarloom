// cedarloom poll: wakes the watcher for a poll now.
import { exactly } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';

export default command({
  help: { order: 120, text: `  poll                             wake the watcher for a poll now` },
  parse(args) { exactly(args, 0, 'poll'); return { name: 'poll' }; },
  run() { console.log(`watcher: ${String(watcher('poll')['watcher'])}`); },
});
