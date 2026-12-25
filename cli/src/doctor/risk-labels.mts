// The open issues that carry a risk label by a class's name from before there were four, in each repository with a watch entry: the
// label still gives its class, but CedarLoom's own labels, filters and block lists name the new one alone.
import { escaped } from '@cedarloom/shared/child';
import { OLD_RISKS } from '@cedarloom/shared/ranks';
import { type Check, type CheckModule } from '../doctor.mts';
import { entryNames, hostEach, labelsOf, type Resolved } from '../plugin.mts';

// shortcut: the newest 100 issues of a repository with each label; page when one holds more.
const LIMIT = 100;
async function checks(resolved: Resolved): Promise<Check[]> {
  const repos = entryNames(resolved), labels = await labelsOf(repos);
  const asks = repos.flatMap((repo) => {
    const own = labels.get(repo);
    // A config the loader refuses has its own line.
    return own === undefined || own instanceof Error ? [] : Object.entries(OLD_RISKS).map(([old, now]) => ({ repo, old: `${own.risk}:${old}`, now: `${own.risk}:${now}` }));
  });
  const read = asks.length ? await hostEach<{ number: number }[]>('issues', 'list', asks.map(({ repo, old }) => ({ repo, args: [repo, { state: 'open', label: old, limit: LIMIT }] }))) : [];
  return asks.flatMap(({ repo, old, now }, i): Check[] => {
    const found = read[i], id = `risk-labels:${repo}:${old}`;
    if (found === undefined || found instanceof Error) return [{ id, status: 'warn', text: escaped(`${repo}: open issues labelled ${old} not read: ${found?.message.split('\n')[0] ?? 'no answer'}`) }];
    return found.length ? [{ id, status: 'warn', text: escaped(`${repo}: ${found.length === LIMIT ? `${LIMIT} or more` : found.length} open issue${found.length === 1 ? '' : 's'} labelled ${old}, whose class has a new name: ${found.map((f) => `#${f.number}`).join(', ')}. Rename the label to ${now}, which keeps it on its issues and pull requests; where that label exists already, give them ${now} first, then delete the old one`) }] : [];
  });
}
export default { order: 135, async run({ resolved }) { const r = await resolved(); return r ? checks(r) : []; } } satisfies CheckModule;
