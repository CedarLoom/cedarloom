// The rights the token of each repository and issue provider lacks, where its host names them (Gitea and Forgejo): of the user config's
// providers, those of each watched repository and those of providers.issueMap. One line per token, of the shell doctor runs in.
import { escaped } from '@cedarloom/shared/child';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { entryNames, hostEach, type Resolved } from '../plugin.mts';

type Rights = { token: string; lacks: string[] } | null;
async function rights(resolved: Resolved): Promise<Check[]> {
  const repos = [null, ...entryNames(resolved)], calls = (keys: (string | null)[]) => keys.map((repo) => ({ repo, args: [] }));
  const answers = (await Promise.all([hostEach<Rights>('repository', 'tokenRights', calls(repos)), hostEach<Rights>('issues', 'tokenRights', calls([...repos, ...Object.keys(resolved.issueMap ?? {})]))])).flat();
  const lacks = new Map<string, Set<string>>(), failed = new Set<string>();
  for (const a of answers) {
    if (a instanceof Error) failed.add(a.message.split('\n')[0] ?? '');
    else if (a) lacks.set(a.token, new Set([...(lacks.get(a.token) ?? []), ...a.lacks]));
  }
  return [
    ...[...lacks].map(([token, few]) => line(`rights:${token}`, few.size === 0, escaped(few.size ? `the token in ${token} lacks the rights ${[...few].join(', ')}: make one that has them too, and put it in the place of the old one` : `the token in ${token} has the rights CedarLoom needs`))),
    ...(failed.size ? [line('rights', false, escaped(`the rights of a token were not read: ${[...failed].join('; ')}`))] : []),
  ];
}
export default { order: 21, async run({ own, resolved }) { const r = own ? await resolved() : undefined; return r ? rights(r) : []; } } satisfies CheckModule;
