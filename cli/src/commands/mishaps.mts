// cedarloom mishaps: the mishap log by cause.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 330, text: `  mishaps [--json]                 the mishap log by cause: Seen count, slug and status; --json adds kind, status date, Seen dates with their repositories, and rates` },
  parse: (args) => ({ name: 'mishaps', json: scan(args, { json: {} }, 'mishaps [--json]').has('json') }),
  run(c) { process.stdout.write(outputOf(pluginScript('packages/monitor/src/mishap.mts'), ['list', ...(c.json ? ['--json'] : [])], 'the mishap list failed')); },
});
