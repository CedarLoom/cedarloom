// cedarloom hold: holds an issue's start.
import { issueArg, scan } from '../arguments.mts';
import { command } from '../command.mts';
import { hold } from '../hold.mts';

export default command({
  help: { order: 150, text: `  hold <owner/repo#n> [--json]     hold an open issue's start: add its repository's deferred label, which the watcher's ready read holds the issue for, a
                                   queued issue too, until release; its reason shows on the board` },
  parse(args) {
    const s = scan(args, { json: {} }, 'hold <owner/repo#n> [--json]', { max: 1 });
    return { name: 'hold', issue: issueArg(s.positionals[0]), json: s.has('json') };
  },
  run: (c) => hold(c.issue, true, c.json),
  action: (c) => ({ command: c.name, target: c.issue }),
});
