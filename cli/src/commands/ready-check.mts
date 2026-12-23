// cedarloom ready-check: checks an issue body against the ready spec rules.
import { resolve } from 'node:path';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 180, text: `  ready-check <file> [--red-first] check an issue body against the ready spec rules (text.mts ready); --red-first also verifies
                                   at least one Check: command fails on origin/HEAD` },
  helps: true,
  parse(args) {
    const usage = 'ready-check <file> [--red-first]', s = scan(args, { 'red-first': {} }, usage, { max: 1 }), [file] = s.positionals;
    if (!file) throw new Usage(usage);
    return { name: 'ready-check', file: resolve(file), redFirst: s.has('red-first') };
  },
  run: (c) => forward(pluginScript('skills/workflow/scripts/text.mts'), ['ready', c.file, ...(c.redFirst ? ['--red-first'] : [])]),
});
