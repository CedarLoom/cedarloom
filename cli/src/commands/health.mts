// cedarloom health: checks each part of CedarLoom with no model call.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 320, text: `  health [--json]                  check each part of CedarLoom with no model call: the watcher, throughput, queue, default and release branches, resources, bugs and tokens; each check has an id, area, status (ok, warn, fail, unknown), value, threshold and a command to look further` },
  parse: (args) => ({ name: 'health', json: scan(args, { json: {} }, 'health [--json]').has('json') }),
  run(c) { process.stdout.write(outputOf(pluginScript('packages/monitor/src/health.mts'), c.json ? ['--json'] : [], 'the health check failed')); },
});
