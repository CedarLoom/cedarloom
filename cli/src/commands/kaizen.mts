// cedarloom kaizen improve: the kaizen improvement backend.
import { Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 430, text: `  kaizen improve <read|group|rank|file|find> [args...]
                                   run the kaizen improvement backend (improve.mts) and forward its arguments and exit code; find --repo <owner/repo>: a project's causes in one run` },
  helps: true,
  parse(args) {
    const [sub, action, ...rest] = args, usage = 'kaizen improve <read|group|rank|file|find> [args...]';
    if (sub !== 'improve' || !action) throw new Usage(usage);
    if ((action === '--help' || action === '-h') && !rest.length) return { name: 'kaizen improve', args: ['--help'] };
    if (!['read', 'group', 'rank', 'file', 'find'].includes(action)) throw new Usage(usage);
    return { name: 'kaizen improve', args: [action, ...rest] };
  },
  run: (c) => forward(pluginScript('packages/monitor/src/improve.mts'), c.args),
});
