// cedarloom mode: what the watcher does in a watched owner's repositories or one repository.
import { type Mode, MODES } from '@cedarloom/shared/order';
import { exactly, LOGIN, repoArg, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';
import { resolved } from '../plugin.mts';
import { readPolledPulls } from '../polled-pulls.mts';
import { discovered, ownerRepositories } from '../repositories.mts';
import { same } from '../values.mts';

const isMode = (value: string | undefined): value is Mode => (MODES as readonly (string | undefined)[]).includes(value);
// Refuses a repository of a watched owner that has no entry and that discovery skips, such as a fork: the entry the mode makes would have
// the watcher poll it, which is watch add's to start.
async function known(repo: string) {
  const { owners } = resolved().watch, [login = ''] = repo.split('/');
  const owner = Object.keys(owners).find((o) => same(o, login));
  if (owner === undefined || Object.keys(owners[owner]?.repos ?? {}).some((r) => same(r, repo)) || readPolledPulls()?.known.some((r) => same(r, repo))) return;
  if (!(await ownerRepositories(owner)).some((r) => same(r.nameWithOwner, repo) && discovered(r))) throw new Error(`${repo}: not watched, as the watcher finds no such repository of ${owner} it may push to that is no fork and not archived; watch it first: cedarloom watch add ${repo}`);
}

export default command({
  help: { order: 220, text: `  mode <owner | owner/repo> <${MODES.join('|')}>
                                   what the watcher does there: nothing, only show it, only fix open pull requests, a red default
                                   branch and security alerts, or build new issues too; a repository's own beats its owner's` },
  parse(args) {
    exactly(args, 2, 'mode');
    const [target, mode] = args;
    if (!isMode(mode)) throw new Usage(`mode: must be one of ${MODES.join(', ')}`);
    return { name: 'mode' as const, target: target !== undefined && LOGIN.test(target) ? target : repoArg(target), mode };
  },
  async run(c) {
    if (c.mode !== 'off' && c.target.includes('/')) await known(c.target);
    write(c);
  },
  action: (c) => ({ command: `mode ${c.mode}`, target: c.target }),
});
