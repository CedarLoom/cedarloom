// cedarloom triage: labels the open tickets that lack a risk or priority label, or prints the last triage.
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

type Triage = { name: 'triage'; args: string[] };
export default command({
  help: { order: 505, text: `  triage [<owner/repo>] [--dry-run | --last] [--json]
                                   give each open ticket without a risk or priority label the missing one, and list those too thin to build from; --dry-run sets no label, --last prints the last triage` },
  helps: true,
  parse(args): Triage {
    const usage = 'triage [<owner/repo>] [--dry-run | --last] [--json]';
    const s = scan(args, { 'dry-run': {}, last: {}, json: {} }, usage, { max: 1 });
    if (s.has('dry-run') && s.has('last')) throw new Usage(usage);
    const [repo] = s.positionals;
    return { name: 'triage', args: [...(repo === undefined ? [] : [repoArg(repo)]), ...s.forwarded([])] };
  },
  run(c) { forward(pluginScript('packages/watcher/src/triage-open.mts'), c.args); },
});
