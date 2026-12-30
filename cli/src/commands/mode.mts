// cedarloom mode: what the watcher does in a watched owner's repositories or one repository.
import { type Mode, MODES } from '@cedarloom/shared/order';
import { LOGIN, repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';
import { resolved } from '../plugin.mts';
import { type Listed, ownerRepositories, refuseDropped, refuseUndiscovered } from '../repositories.mts';
import { same } from '../values.mts';

const isChange = (value: string): value is Mode | 'follow' => [...MODES, 'follow'].includes(value);
const USAGE = `mode <owner | owner/repo> <${MODES.join('|')}|follow> [--follow <owner/repo>]...`;

export default command({
  help: { order: 220, text: `  mode <owner | owner/repo> <${MODES.join('|')}>
                                   what the watcher does there: only show it, only fix open pull requests and a red default
                                   branch (merging where the level of autonomy allows it, security alerts only with the trigger
                                   alerts) and refine labelled issues, or build new issues too; a repository's own beats its owner's
  mode <owner/repo> follow         take the repository's own mode out, so its owner's holds
  mode <owner> <${MODES.join('|')}> --follow <owner/repo>...
                                   set the owner's mode and let the named repositories follow it, in one write` },
  parse(args) {
    const { positionals, all } = scan(args, { follow: { value: 'plain', multiple: true } }, USAGE, { max: 2 });
    const [name, mode] = positionals;
    if (name === undefined || mode === undefined) throw new Usage(USAGE);
    const owner = LOGIN.test(name), target = owner ? name : repoArg(name);
    if (!isChange(mode)) throw new Usage(`mode: must be one of ${MODES.join(', ')}, or follow`);
    if (mode === 'follow' && owner) throw new Usage(`mode: follow is a repository's, whose owner's mode then holds; ${USAGE}`);
    const follow = all('follow').map(repoArg);
    if (follow.length && !(owner && follow.every((repo) => same(repo.split('/')[0] ?? '', target)))) throw new Usage(`mode: --follow names repositories of the owner whose mode is set; ${USAGE}`);
    return { name: 'mode' as const, target, mode, ...(follow.length ? { follow } : {}) };
  },
  async run(c) {
    // The entry it makes would have the watcher poll it, which is watch add's to start.
    const cfg = resolved();
    // Every repository here is of one owner, so one listing does for all.
    let listed: Promise<Listed[]> | undefined;
    const list = (owner: string) => (listed ??= ownerRepositories(owner));
    for (const repo of [c.target, ...c.follow ?? []].filter((t) => t.includes('/'))) await refuseUndiscovered(cfg, repo, undefined, list);
    for (const repo of c.mode === 'follow' ? [c.target] : c.follow ?? []) await refuseDropped(cfg, repo, list);
    write(c);
  },
  action: (c) => ({ command: `mode ${c.mode}`, target: c.target }),
});
