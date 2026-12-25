// The host's rules on the default branch and release tag, the settings and the security alerts of each repository the user config names that the watcher polls: a watch entry, or a section of a watched owner's
// repository; the rest of watch.owners need discovery, which the watcher does.
import { ALERT_KINDS } from '@cedarloom/contracts/tracker';
import { PLAN_WITHOUT_RULES } from '@cedarloom/contracts/tracker-rules';
import { escaped } from '@cedarloom/shared/child';
import { modeOf } from '@cedarloom/shared/order';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { configsOf, entryNames, hostEach, pluginScript, type Resolved, userFile } from '../plugin.mts';
import { started } from '../process.mts';
import { scriptGate } from '../pulls.mts';
import { cedarloomFiles } from '../repositories.mts';
import { userDoc } from '../user-config.mts';
import { isObject, same } from '../values.mts';

// The login of repo's owner as watch.owners writes it, where the watcher discovers that owner's repositories.
const ownerOf = (resolved: Resolved, repo: string) => Object.keys(resolved.watch.owners).find((login) => same(login, repo.split('/')[0] ?? ''));
// A repository its host does not find: the user config keys that name it, and the command that stops watching it.
const gone = (repo: string, resolved: Resolved, sections: string[], why: string) => {
  const watched = [
    ...Object.entries(resolved.watch.owners).flatMap(([owner, o]) => Object.keys(o.repos).filter((k) => same(k, repo)).map((k) => `watch.owners.${owner}.repos.${k}`)),
    ...Object.keys(resolved.watch.repos).filter((k) => same(k, repo)).map((k) => `watch.repos.${k}`),
  ];
  const keys = [...watched, ...sections.filter((k) => same(k, repo)).map((k) => `repos.${k}`)];
  return `${repo}: no such repository (${why}): it no longer exists, was renamed, or this login cannot see it. Remove ${keys.join(' and ')} from ${userFile()}, or stop watching it: cedarloom watch remove ${repo}`;
};
// What the plugin's host-rules.mts prints of a repository, or why it read nothing.
type Compared = { branch: string; guarded: boolean; missing: string[]; unread: string[]; uncertain: string[]; bypassed: string[]; unbound?: string[]; optional?: string[]; checked?: boolean | null; refs?: Record<string, string>; pages?: { rules: string; settings: string }; changed: string[] | null };
type Read = Compared | { why: string };
// A line of the script's output; undefined for one of another form, as a plugin of another version prints.
const readOf = (text: string): Read & { repo: string } | undefined => { try { return JSON.parse(text); } catch { return undefined; } };
// The rules of each repository, read by four runs of the script at once, each with its share of them. Past 40 repositories one run reads
// them all: about 18 calls each, four runs would pass the 900 a minute GitHub allows
// (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-secondary-rate-limits).
export async function hostRules(repos: string[]): Promise<Map<string, Read>> {
  const runs = repos.length > 40 ? 1 : Math.min(4, repos.length);
  const shares = Array.from({ length: runs }, (_, run) => repos.filter((_repo, i) => i % runs === run));
  return new Map((await Promise.all(shares.map(async (share) => {
    const out = await scriptGate(() => started(process.execPath, [pluginScript('packages/watcher/src/host-rules.mts'), ...share], { timeout: 120_000 * share.length, killSignal: 'SIGKILL' }));
    const read = new Map(out.stdout.split('\n').flatMap((text) => { const r = readOf(text); return r?.repo ? [[r.repo, r] as const] : []; }));
    return share.map((repo) => [repo, read.get(repo) ?? { why: out.stderr.trim() || 'no answer' }] as const);
  }))).flat());
}
// The line of a private repository on a GitHub plan without branch rules, where why says so.
export const withoutRules = (repo: string, why: string) => (PLAN_WITHOUT_RULES.test(why) ? `${repo}: this GitHub plan has no branch rules for a private repository, so CedarLoom's own checks are the only protection there` : null);
function check(repo: string, resolved: Resolved, sections: string[], config: Resolved | Error, read: Read): Check[] {
  const id = `ruleset:${repo}`;
  if ('why' in read) {
    const plan = withoutRules(repo, read.why);
    if (plan !== null) return [{ id, status: 'advice', text: plan }];
    return [line(id, false, /\(HTTP 404\)/.test(read.why) ? gone(repo, resolved, sections, read.why) : `${repo}: branch rules not read: ${read.why}`)];
  }
  // Doctor also runs with a plugin of another version, whose answer may lack unbound, optional, checked, refs and pages.
  const { branch, guarded, missing, unread, uncertain, bypassed, unbound = [], optional = [], checked, refs = {}, pages, changed } = read;
  const text = [
    missing.length ? `missing at the host: ${missing.join('; ')}` : uncertain.length ? '' : `${branch} has the host rules CedarLoom relies on`,
    ...(uncertain.length ? [`not found, but may be in what is not readable: ${uncertain.join('; ')}`] : []),
    ...(unread.length ? [`not readable: ${unread.join(', ')}`] : []),
    ...(bypassed.length ? [`this login can always bypass: ${bypassed.join(', ')}`] : []),
    ...(unbound.length ? [`required, but bound to no app, so any app or commit status may report it: ${unbound.join(', ')}`] : []),
    ...(optional.length ? [`optional, not set: ${optional.join(', ')}`] : []),
    ...(changed?.length ? [`changed since the last read: ${changed.join(', ')}`] : []),
  ].filter(Boolean).join('. ');
  // The watcher waits for the checks branchRules names, so there a pull request without them does not merge.
  const unchecked = checked === false && !(config instanceof Error) && config.merge && !config.branchRules.add.requiredChecks?.length;
  return [
    { id, status: !guarded ? 'fail' : missing.length || uncertain.length || bypassed.length || unbound.length ? 'warn' : 'pass', text: escaped(`${repo}: ${text}`) },
    ...(unchecked ? [{ id: `required-check:${repo}`, status: 'warn' as const, text: escaped(`${repo}: ${branch} requires no check while merge is on, so a pull request without checks merges${pages ? `: require one at ${pages.rules}` : ''}`) }] : []),
    ...Object.entries(refs).map(([ref, said]) => ({ id: `ruleset:${repo}:${ref}`, status: 'warn' as const, text: escaped(said) })),
  ];
}
// By repository, a line for each kind of security alert that is off or cannot be read. One list holds every read, so few processes make them.
// shortcut: GitHub alone, as the other providers answer a refused alert read with no alert; name them once those reads tell.
async function alerts(repos: string[]): Promise<Map<string, Check[]>> {
  const asked = repos.flatMap((repo) => ALERT_KINDS.map((kind) => ({ repo, args: [repo, kind] })));
  const read = await hostEach<unknown[]>('repository', 'alerts', asked);
  return new Map(repos.map((repo, r) => [repo, ALERT_KINDS.flatMap((kind, i): Check[] => {
    const failed = read[r * ALERT_KINDS.length + i];
    if (!(failed instanceof Error)) return [];
    const off = /disabled|not enabled|must be enabled|no analysis found/i.test(failed.message);
    return [{ id: `alerts:${repo}:${kind}`, status: off ? 'advice' : 'warn', text: escaped(`${repo}: ${kind} alerts ${off ? 'are off' : 'cannot be read'}, so the watcher sees none: ${failed.message.split('\n')[0]}`) }];
  })]));
}
async function checks(resolved: Resolved): Promise<Check[]> {
  const { repos: named } = userDoc(), sections = Object.keys(isObject(named) ? named : {});
  const repos = [...new Set([...entryNames(resolved), ...sections.filter((r) => ownerOf(resolved, r) !== undefined && modeOf(resolved.watch, r) !== 'off')].filter((r) => !r.startsWith('//')))];
  if (!repos.length) return [];
  // Each repository's config with the cedarloom.json of its default branch, as the watcher reads it, and its alerts, beside the rules.
  const others = async () => {
    const files = await cedarloomFiles(repos), configs = await configsOf(new Map([...files].flatMap(([repo, file]) => (file instanceof Error ? [] : [[repo, file] as const]))));
    const read = repos.map((repo) => { const file = files.get(repo); return { repo, config: file instanceof Error ? file : configs.get(repo) ?? new Error(`${repo}: no config printed`) }; });
    const alerted = await alerts(read.flatMap(({ repo, config }) => (config instanceof Error || !config.alerts.enabled ? [] : [repo])));
    return read.map(({ repo, config }) => {
      const unread: Check[] = config instanceof Error ? [{ id: `alerts:${repo}`, status: 'warn', text: escaped(`${config.message}. Not checked: its security alerts, and whether merge is on without a required check`) }] : [];
      return { repo, config, read: alerted.get(repo) ?? unread };
    });
  };
  const [rules, rest] = await Promise.all([hostRules(repos), others()]);
  // One line for all: merge is on, and the merge row asks at every risk, so each merge waits for the owner.
  const waiting = rest.flatMap(({ repo, config }) => (!(config instanceof Error) && config.merge && config.answers['merge']?.['low'] === 'ask' ? [repo] : []));
  return [
    ...(waiting.length ? [{ id: 'merge-level', status: 'advice' as const, text: escaped(`merge is on for ${waiting.join(', ')}, but every merge there waits for you. To let the watcher merge up to medium risk: cedarloom config set autonomy.actions.merge '{"low":"notify","medium":"notify","high":"ask","critical":"ask"}'`) }] : []),
    ...rest.flatMap(({ repo, config, read }) => [...check(repo, resolved, sections, config, rules.get(repo) ?? { why: 'no answer' }), ...read]),
  ];
}
export default { order: 130, async run({ resolved }) { const r = await resolved(); return r ? checks(r) : []; } } satisfies CheckModule;
