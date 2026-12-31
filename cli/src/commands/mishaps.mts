// cedarloom mishaps: the mishap log by cause, as the script of the kaizen skill that writes it lists it.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 330, text: `  mishaps [--json]                 the mishap log by cause, returned ones first: Seen count, slug and status; --json adds kind, status date, whether it returned, Seen dates with their repositories, and rates` },
  parse: (args) => ({ name: 'mishaps', json: scan(args, { json: {} }, 'mishaps [--json]').has('json') }),
  run(c) { process.stdout.write(outputOf(pluginScript('packages/shared/src/skill-run.mts'), ['kaizen', 'mishap.mts', 'list', ...(c.json ? ['--json'] : [])], 'the mishap list failed')); },
});
