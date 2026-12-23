// cedarloom proposals: the local proposals, filed, dismissed or restored.
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

// proposals's arguments: list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin <origin>] [--json], file <id> [--json], dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json], restore <id> [--json].
function proposalsArgs(args: string[]): Proposals {
  const [sub, ...rest] = args, plain = { value: 'plain' } as const;
  if (sub === 'list') {
    const usage = 'proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog|kaizen] [--json]';
    const s = scan(rest, { status: plain, repo: plain, origin: plain, json: {} }, usage);
    const status = s.one('status'), repo = s.one('repo'), origin = s.one('origin');
    if ((status !== undefined && !['open', 'filed', 'dismissed', 'all'].includes(status)) || (origin !== undefined && !['backlog', 'kaizen'].includes(origin))) throw new Usage(usage);
    return { name: 'proposals', args: ['list', ...(status === undefined ? [] : ['--status', status]), ...(repo === undefined ? [] : ['--repo', repoArg(repo)]), ...(origin === undefined ? [] : ['--origin', origin]), ...(s.has('json') ? ['--json'] : [])] };
  }
  if (sub === 'file' || sub === 'restore') {
    const usage = `proposals ${sub} <id> [--json]`;
    const s = scan(rest, { json: {} }, usage, { max: 1 }), [id] = s.positionals;
    if (id === undefined) throw new Usage(usage);
    return { name: 'proposals', args: [sub, id, ...(s.has('json') ? ['--json'] : [])] };
  }
  if (sub === 'dismiss') {
    const usage = 'proposals dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json]';
    const s = scan(rest, { type: plain, reason: plain, json: {} }, usage, { max: 1 }), [id] = s.positionals, type = s.one('type'), reason = s.one('reason');
    if (id === undefined || (type !== undefined && !['wontfix', 'fixed', 'wrong'].includes(type))) throw new Usage(usage);
    return { name: 'proposals', args: ['dismiss', id, ...(type === undefined ? [] : ['--type', type]), ...(reason === undefined ? [] : ['--reason', reason]), ...(s.has('json') ? ['--json'] : [])] };
  }
  throw new Usage('proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog|kaizen] [--json], proposals file <id> [--json], proposals dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json] or proposals restore <id> [--json]');
}

type Proposals = { name: 'proposals'; args: string[] };
export default command({
  help: { order: 520, text: `  proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin <origin>] [--json]
                                   list local proposals in the watcher's state folder (open by default)
  proposals file <id> [--json]     file an open local proposal as an issue through its repository's configured issue provider
  proposals dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json]
                                   dismiss a local proposal: as wontfix (the default) its fingerprint stays suppressed; as fixed or wrong
                                   a later proposal of it opens again, naming the dismissed one in recurrenceOf
  proposals restore <id> [--json]  restore a dismissed local proposal to open` },
  helps: true,
  parse: proposalsArgs,
  run: (c) => forward(pluginScript('packages/watcher/src/proposals.mts'), c.args),
  action: (c) => (c.args[0] === 'list' ? undefined : { command: `proposals ${c.args[0]}`, target: c.args[1] ?? '' }),
});
