// cedarloom resume: ends a pause. Its usage line is pause's.
import { exactly, repoArg } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';

export default command({
  parse(args) { exactly(args, 1, 'resume'); return { name: 'resume' as const, repo: repoArg(args[0]) }; },
  run(c) { write(c); },
  action: (c) => ({ command: c.name, target: c.repo }),
});
