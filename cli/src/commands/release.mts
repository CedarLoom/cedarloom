// cedarloom release: lifts a hold.
import { entryArg, scan } from '../arguments.mts';
import { command } from '../command.mts';
import { hold } from '../hold.mts';

export default command({
  help: { order: 160, text: `  release <owner/repo#n|KEY-n> [--json]  lift a hold: remove the deferred label` },
  parse(args) {
    const s = scan(args, { json: {} }, 'release <owner/repo#n|KEY-n> [--json]', { max: 1 });
    return { name: 'release', issue: entryArg(s.positionals[0]), json: s.has('json') };
  },
  run: (c) => hold(c.issue, false, c.json),
  action: (c) => ({ command: c.name, target: c.issue }),
});
