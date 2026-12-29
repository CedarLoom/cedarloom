// cedarloom mode: what the watcher does in a watched owner's repositories or one repository.
import { type Mode, MODES } from '@cedarloom/shared/order';
import { exactly, LOGIN, repoArg, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';
import { resolved } from '../plugin.mts';
import { refuseUndiscovered } from '../repositories.mts';

const isMode = (value: string | undefined): value is Mode => (MODES as readonly (string | undefined)[]).includes(value);

export default command({
  help: { order: 220, text: `  mode <owner | owner/repo> <${MODES.join('|')}>
                                   what the watcher does there: nothing, only show it, only fix open pull requests and a red default
                                   branch (merging where the level of autonomy allows it, security alerts only with the trigger
                                   alerts) and refine labelled issues, or build new issues too; a repository's own beats its owner's` },
  parse(args) {
    exactly(args, 2, 'mode');
    const [target, mode] = args;
    if (!isMode(mode)) throw new Usage(`mode: must be one of ${MODES.join(', ')}`);
    return { name: 'mode' as const, target: target !== undefined && LOGIN.test(target) ? target : repoArg(target), mode };
  },
  async run(c) {
    // The entry it makes would have the watcher poll it, which is watch add's to start.
    if (c.mode !== 'off' && c.target.includes('/')) await refuseUndiscovered(resolved(), c.target);
    write(c);
  },
  action: (c) => ({ command: `mode ${c.mode}`, target: c.target }),
});
