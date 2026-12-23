// cedarloom hold: holds an issue's start.
import { exactly, issueArg } from '../arguments.mts';
import { command } from '../command.mts';
import { hold } from '../hold.mts';

export default command({
  help: { order: 150, text: `  hold <owner/repo#n>              hold an open issue's start: add its repository's deferred label, which the watcher's ready read holds the issue for, a
                                   queued issue too, until release; its reason shows on the board` },
  parse(args) { exactly(args, 1, 'hold'); return { name: 'hold', issue: issueArg(args[0]) }; },
  run: (c) => hold(c.issue, true),
  action: (c) => ({ command: c.name, target: c.issue }),
});
