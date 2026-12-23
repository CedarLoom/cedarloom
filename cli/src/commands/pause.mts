// cedarloom pause: starts and merges nothing in a watched repository. Its usage line names resume too.
import { exactly, repoArg } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';

export default command({
  help: { order: 220, text: `  pause | resume <owner/repo>      start and merge nothing in a watched repository, or again` },
  parse(args) { exactly(args, 1, 'pause'); return { name: 'pause' as const, repo: repoArg(args[0]) }; },
  run(c) { write(c); },
  action: (c) => ({ command: c.name, target: c.repo }),
});
