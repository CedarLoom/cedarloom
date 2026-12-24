// cedarloom notify test: a test notice to every place notifications go.
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const USAGE = 'notify test';
export default command({
  help: { order: 545, text: '  notify test                      send a test notice to every place notifications go, and show which one failed and why' },
  helps: true,
  parse(args) {
    const { positionals } = scan(args, {}, USAGE, { max: 1 });
    if (positionals[0] !== 'test') throw new Usage(USAGE);
    return { name: 'notify' } as const;
  },
  run: () => forward(pluginScript('packages/watcher/src/notify-test.mts'), []),
});
