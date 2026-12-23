// cedarloom claim: claims an issue for a worker outside the watcher, or releases an owner's claims.
import { Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

export default command({
  help: { order: 200, text: `  claim <ref> --owner <name> [--json]
                                   claim an issue for a worker outside the watcher: sets the session label and posts an owner comment;
                                   run again it is the heartbeat, and the watcher releases a claim with none for sessionHours
  claim release --owner <name> [--repo <repo>] [--json]
                                   remove the session label from every open issue of the repository (default: this clone's) that
                                   the owner claimed` },
  parse(args) {
    if (!args.length) throw new Usage('claim <ref> --owner <name> [--json] | claim release --owner <name> [--repo <repo>] [--json]');
    return { name: 'claim', args };
  },
  run(c) { forward(pluginScript('packages/providers/src/tracker/issue.mts'), ['claim', ...c.args]); },
});
