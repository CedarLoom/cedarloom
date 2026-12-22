// cedarloom backlog: fetches a repository's issues and applies or records a plan for them.
import { resolve } from 'node:path';
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

// backlog's arguments: fetch <owner/repo> [--state open|closed|all] [--trusted-only], apply --plan <file> [--apply], propose <file> [--dry-run].
function backlogArgs(args: string[]): Backlog {
  const [sub, ...rest] = args;
  if (sub === 'fetch') {
    const usage = 'backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only]';
    const s = scan(rest, { state: { value: 'plain' }, 'trusted-only': {} }, usage, { max: 1 });
    const [repo] = s.positionals, state = s.one('state');
    if (repo === undefined || (state !== undefined && !['open', 'closed', 'all'].includes(state))) throw new Usage(usage);
    return { name: 'backlog', args: ['fetch', repoArg(repo), ...(state === undefined ? [] : ['--state', state]), ...(s.has('trusted-only') ? ['--trusted-only'] : [])] };
  }
  if (sub === 'apply') {
    const usage = 'backlog apply --plan <file> [--apply]';
    const s = scan(rest, { plan: { value: 'plain' }, apply: {} }, usage), plan = s.one('plan');
    if (plan === undefined) throw new Usage(usage);
    return { name: 'backlog', args: ['apply', '--plan', resolve(plan), ...(s.has('apply') ? ['--apply'] : [])] };
  }
  if (sub === 'propose') {
    const usage = 'backlog propose <file> [--dry-run]';
    const s = scan(rest, { 'dry-run': {} }, usage, { max: 1 }), [file] = s.positionals;
    if (file === undefined) throw new Usage(usage);
    return { name: 'backlog', args: ['propose', resolve(file), ...(s.has('dry-run') ? ['--dry-run'] : [])] };
  }
  throw new Usage('backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only], backlog apply --plan <file> [--apply] or backlog propose <file> [--dry-run]');
}

type Backlog = { name: 'backlog'; args: string[] };
export default command({
  help: { order: 510, text: `  backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only]
                                   fetch every issue of the repository through its configured issue provider into .cedarloom/backlog/
  backlog apply --plan <file> [--apply]
                                   preview the approved actions of a backlog plan, or apply them with --apply when the ledger sets plan-and-apply
  backlog propose <file> [--dry-run]
                                   record backlog proposals locally in proposals.jsonl, skipping suppressed fingerprints and creating zero tracker issues` },
  helps: true,
  parse: backlogArgs,
  run(c) { forward(pluginScript('packages/watcher/src/backlog.mts'), c.args); },
});
