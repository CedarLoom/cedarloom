// The host's rules on the default branch and release tag, and the settings, of each repository the user config names that the watcher polls: a watch entry, or a section of a watched owner's
// repository; the rest of watch.owners need discovery, which the watcher does.
import { escaped } from '@cedarloom/shared/child';
import { enabledOf } from '@cedarloom/shared/order';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { entryNames, pluginScript, type Resolved, userFile } from '../plugin.mts';
import { started } from '../process.mts';
import { scriptGate } from '../pulls.mts';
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
// What the plugin's host-rules.mts prints of a repository.
type Compared = { branch: string; guarded: boolean; missing: string[]; unread: string[]; uncertain: string[]; bypassed: string[]; optional?: string[]; changed: string[] | null };
async function check(repo: string, resolved: Resolved, sections: string[]): Promise<Check> {
  const id = `ruleset:${repo}`, out = await scriptGate(() => started(process.execPath, [pluginScript('packages/watcher/src/host-rules.mts'), repo], { timeout: 120_000, killSignal: 'SIGKILL' }));
  const why = out.stderr.trim();
  // GitHub Free shows no rulesets of a private repository: it answers 403 with an upgrade message. Nothing the owner fixes.
  if (/Upgrade to GitHub .*\(HTTP 403\)/.test(why)) return { id, status: 'advice', text: `${repo}: rulesets cannot be read on this GitHub plan: the guard and the scopes of the agents' token protect it instead` };
  if (/\(HTTP 404\)/.test(why)) return line(id, false, gone(repo, resolved, sections, why));
  if (out.status !== 0) return line(id, false, `${repo}: branch rules not read: ${why || 'no answer'}`);
  // Doctor also runs with a plugin of another version, whose answer may lack optional.
  const { branch, guarded, missing, unread, uncertain, bypassed, optional = [], changed } = JSON.parse(out.stdout) as Compared;
  const text = [
    missing.length ? `missing at the host: ${missing.join('; ')}` : uncertain.length ? '' : `${branch} has the host rules CedarLoom relies on`,
    ...(uncertain.length ? [`not found, but may be in what is not readable: ${uncertain.join('; ')}`] : []),
    ...(unread.length ? [`not readable: ${unread.join(', ')}`] : []),
    ...(bypassed.length ? [`this login can always bypass: ${bypassed.join(', ')}`] : []),
    ...(optional.length ? [`optional, not set: ${optional.join(', ')}`] : []),
    ...(changed?.length ? [`changed since the last read: ${changed.join(', ')}`] : []),
  ].filter(Boolean).join('. ');
  return { id, status: !guarded ? 'fail' : missing.length || uncertain.length || bypassed.length ? 'warn' : 'pass', text: escaped(`${repo}: ${text}`) };
}
async function checks(resolved: Resolved): Promise<Check[]> {
  const { repos: named } = userDoc(), sections = Object.keys(isObject(named) ? named : {});
  const repos = [...new Set([...entryNames(resolved), ...sections.filter((r) => ownerOf(resolved, r) !== undefined && enabledOf(resolved.watch, r))].filter((r) => !r.startsWith('//')))];
  return Promise.all(repos.map((repo) => check(repo, resolved, sections)));
}
export default { order: 130, async run({ resolved }) { const r = await resolved(); return r ? checks(r) : []; } } satisfies CheckModule;
