// cedarloom release: lifts a hold.
import { exactly, issueArg } from '../arguments.mts';
import { command } from '../command.mts';
import { hold } from '../hold.mts';

export default command({
  help: { order: 160, text: `  release <owner/repo#n>           lift a hold: remove the deferred label` },
  parse(args) { exactly(args, 1, 'release'); return { name: 'release', issue: issueArg(args[0]) }; },
  run: (c) => hold(c.issue, false),
  action: (c) => ({ command: c.name, target: c.issue }),
});
