// cedarloom notify test: a test notice to every place notifications go.
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const USAGE = 'notify test [--json]';
export default command({
  help: { order: 545, text: '  notify test [--json]             send a test notice to every place notifications go, and show which one failed and why' },
  parse(args) {
    const s = scan(args, { json: {} }, USAGE, { max: 1 });
    if (s.positionals[0] !== 'test') throw new Usage(USAGE);
    return { name: 'notify', args: s.has('json') ? ['--json'] : [] } as const;
  },
  run: (c) => forward(pluginScript('packages/watcher/src/notify-test.mts'), c.args),
});
