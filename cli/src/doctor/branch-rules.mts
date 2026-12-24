// The host's rules on the default branch and release tag, the settings and the security alerts of each repository the user config names that the watcher polls: a watch entry, or a section of a watched owner's
// repository; the rest of watch.owners need discovery, which the watcher does.
import { ALERT_KINDS } from '@cedarloom/contracts/tracker';
import { escaped } from '@cedarloom/shared/child';
import { enabledOf } from '@cedarloom/shared/order';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { configsOf, entryNames, hostEach, pluginScript, type Resolved, userFile } from '../plugin.mts';
import { started } from '../process.mts';
import { scriptGate } from '../pulls.mts';
import { cedarloomFiles } from '../repositories.mts';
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
// What the plugin's host-rules.mts prints of a repository, or why it prints nothing.
type Compared = { branch: string; guarded: boolean; missing: string[]; unread: string[]; uncertain: string[]; bypassed: string[]; optional?: string[]; checked?: boolean | null; refs?: Record<string, string>; pages?: { rules: string; settings: string }; changed: string[] | null };
export async function hostRules(repo: string): Promise<Compared | { why: string }> {
  const out = await scriptGate(() => started(process.execPath, [pluginScript('packages/watcher/src/host-rules.mts'), repo], { timeout: 120_000, killSignal: 'SIGKILL' }));
  return out.status === 0 ? JSON.parse(out.stdout) as Compared : { why: out.stderr.trim() || 'no answer' };
}
// The line of a private repository on a GitHub plan without branch rules, where why says so: GitHub answers 403 with an upgrade message.
export const withoutRules = (repo: string, why: string) => (/Upgrade to GitHub .*\(HTTP 403\)/.test(why) ? `${repo}: this GitHub plan has no branch rules for a private repository, so CedarLoom's own checks are the only protection there` : null);
async function check(repo: string, resolved: Resolved, sections: string[], config: Resolved | Error): Promise<Check[]> {
  const id = `ruleset:${repo}`, read = await hostRules(repo);
  if ('why' in read) {
    const plan = withoutRules(repo, read.why);
    if (plan !== null) return [{ id, status: 'advice', text: plan }];
    return [line(id, false, /\(HTTP 404\)/.test(read.why) ? gone(repo, resolved, sections, read.why) : `${repo}: branch rules not read: ${read.why}`)];
  }
  // Doctor also runs with a plugin of another version, whose answer may lack optional, checked, refs and pages.
  const { branch, guarded, missing, unread, uncertain, bypassed, optional = [], checked, refs = {}, pages, changed } = read;
  const text = [
    missing.length ? `missing at the host: ${missing.join('; ')}` : uncertain.length ? '' : `${branch} has the host rules CedarLoom relies on`,
    ...(uncertain.length ? [`not found, but may be in what is not readable: ${uncertain.join('; ')}`] : []),
    ...(unread.length ? [`not readable: ${unread.join(', ')}`] : []),
    ...(bypassed.length ? [`this login can always bypass: ${bypassed.join(', ')}`] : []),
    ...(optional.length ? [`optional, not set: ${optional.join(', ')}`] : []),
    ...(changed?.length ? [`changed since the last read: ${changed.join(', ')}`] : []),
  ].filter(Boolean).join('. ');
  // The watcher waits for the checks branchRules names, so there a pull request without them does not merge.
  const unchecked = checked === false && !(config instanceof Error) && config.merge && !config.branchRules.add.requiredChecks?.length;
  return [
    { id, status: !guarded ? 'fail' : missing.length || uncertain.length || bypassed.length ? 'warn' : 'pass', text: escaped(`${repo}: ${text}`) },
    ...(unchecked ? [{ id: `required-check:${repo}`, status: 'warn' as const, text: escaped(`${repo}: ${branch} requires no check while merge is on, so a pull request without checks merges${pages ? `: require one at ${pages.rules}` : ''}`) }] : []),
    ...Object.entries(refs).map(([ref, said]) => ({ id: `ruleset:${repo}:${ref}`, status: 'warn' as const, text: escaped(said) })),
  ];
}
// A line for each kind of security alert that is off or cannot be read, while the watcher is to read them.
// shortcut: GitHub alone, as the other providers answer a refused alert read with no alert; name them once those reads tell.
async function alerts(repo: string): Promise<Check[]> {
  const read = await hostEach<unknown[]>('repository', 'alerts', ALERT_KINDS.map((kind) => ({ repo, args: [repo, kind] })));
  return ALERT_KINDS.flatMap((kind, i): Check[] => {
    const failed = read[i];
    if (!(failed instanceof Error)) return [];
    const off = /disabled|not enabled|must be enabled|no analysis found/i.test(failed.message);
    return [{ id: `alerts:${repo}:${kind}`, status: off ? 'advice' : 'warn', text: escaped(`${repo}: ${kind} alerts ${off ? 'are off' : 'cannot be read'}, so the watcher sees none: ${failed.message.split('\n')[0]}`) }];
  });
}
async function checks(resolved: Resolved): Promise<Check[]> {
  const { repos: named } = userDoc(), sections = Object.keys(isObject(named) ? named : {});
  const repos = [...new Set([...entryNames(resolved), ...sections.filter((r) => ownerOf(resolved, r) !== undefined && enabledOf(resolved.watch, r))].filter((r) => !r.startsWith('//')))];
  if (!repos.length) return [];
  // Each repository's config with the cedarloom.json of its default branch, as the watcher reads it.
  const files = await cedarloomFiles(repos), configs = await configsOf(new Map([...files].flatMap(([repo, file]) => (file instanceof Error ? [] : [[repo, file] as const]))));
  return (await Promise.all(repos.map(async (repo) => {
    const file = files.get(repo), config = file instanceof Error ? file : configs.get(repo) ?? new Error(`${repo}: no config printed`);
    const unread: Check[] = config instanceof Error ? [{ id: `alerts:${repo}`, status: 'warn', text: escaped(`${config.message}. Not checked: its security alerts, and whether merge is on without a required check`) }] : [];
    return (await Promise.all([check(repo, resolved, sections, config), config instanceof Error || !config.alerts.enabled ? unread : alerts(repo)])).flat();
  }))).flat();
}
export default { order: 130, async run({ resolved }) { const r = await resolved(); return r ? checks(r) : []; } } satisfies CheckModule;
