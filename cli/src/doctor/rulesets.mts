// The rulesets of each repository the user config names that the watcher polls: a watch entry, or a section of a watched owner's
// repository; the rest of watch.owners need discovery, which the watcher does.
import { enabledOf } from '@cedarloom/shared/order';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { entryNames, hostEach, type Resolved, userFile } from '../plugin.mts';
import { userDoc } from '../user-config.mts';
import { isObject, same } from '../values.mts';

// The login of repo's owner as watch.owners writes it, where the watcher discovers that owner's repositories.
const ownerOf = (resolved: Resolved, repo: string) => Object.keys(resolved.watch.owners).find((login) => same(login, repo.split('/')[0] ?? ''));
// A repository its host does not find: the user config keys that name it, and the command that stops watching it, set on its watch
// entry, else under its watched owner, where the loader takes it.
const gone = (repo: string, resolved: Resolved, sections: string[], why: string) => {
  const watched = [
    ...Object.entries(resolved.watch.owners).flatMap(([owner, o]) => Object.keys(o.repos).filter((k) => same(k, repo)).map((k) => `watch.owners.${owner}.repos.${k}`)),
    ...Object.keys(resolved.watch.repos).filter((k) => same(k, repo)).map((k) => `watch.repos.${k}`),
  ];
  const keys = [...watched, ...sections.filter((k) => same(k, repo)).map((k) => `repos.${k}`)];
  return `${repo}: no such repository (${why}): it no longer exists, was renamed, or this login cannot see it. Remove ${keys.join(' and ')} from ${userFile()}, or stop watching it: cedarloom config set ${watched[0] ?? `watch.owners.${ownerOf(resolved, repo)}.repos.${repo}`}.enabled false`;
};
async function checks(resolved: Resolved): Promise<Check[]> {
  const { repos: named } = userDoc(), sections = Object.keys(isObject(named) ? named : {});
  const repos = [...new Set([...entryNames(resolved), ...sections.filter((r) => ownerOf(resolved, r) !== undefined && enabledOf(resolved.watch, r))].filter((r) => !r.startsWith('//')))];
  const read = await hostEach<unknown[]>('repository', 'rulesets', repos.map((repo) => ({ repo, args: [repo] })));
  return repos.map((repo, i): Check => {
    const rulesets = read[i];
    // GitHub Free shows no rulesets of a private repository: it answers 403 with an upgrade message. Nothing the owner fixes.
    if (rulesets instanceof Error && /Upgrade to GitHub .*\(HTTP 403\)/.test(rulesets.message)) return { id: `ruleset:${repo}`, status: 'advice', text: `${repo}: rulesets cannot be read on this GitHub plan` };
    if (rulesets instanceof Error && /\(HTTP 404\)/.test(rulesets.message)) return line(`ruleset:${repo}`, false, gone(repo, resolved, sections, rulesets.message));
    if (!Array.isArray(rulesets)) return line(`ruleset:${repo}`, false, `${repo}: rulesets not read: ${rulesets?.message ?? 'no answer'}`);
    return line(`ruleset:${repo}`, rulesets.length > 0, `${repo}: ${rulesets.length ? `rulesets: ${rulesets.length}` : 'no ruleset: protect the default branch with one that requires the checks'}`);
  });
}
export default { order: 130, async run({ resolved }) { const r = await resolved(); return r ? checks(r) : []; } } satisfies CheckModule;
