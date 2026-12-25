// Compares the rules a repository's host has on its default branch and its newest release's tag, and the repository's settings, with those CedarLoom relies on, for
// cedarloom doctor. It reads the host whatever branch-rules.json keeps, keeps that read (branch-rules.mts), and changes nothing at the host.
// Usage: node host-rules.mts <owner/repo>...
// Prints one JSON document per repository, each on its line once it is read: repo, and why where the read failed, else branch, the default branch; guarded, whether a rule compared protects it or a rule source this login may not read could; missing, the rules not found, by
// their names at the host; unread, what this login or this provider's read does not show; uncertain, the branch rules not found that a source this login may not read could hold; bypassed, the rule sources this login may
// always bypass; unbound, the required checks of a GitHub branch that are bound to no app, so any app or commit status may report them; optional, the rules of the default branch it has not that are the owner's choice; checked, whether that branch requires a check, null unread; refs, the lines on a GitHub release tag
// and branch stable no ruleset protects (refWarnings), which missing leaves out; pages, the host's settings pages of its rules and its other settings; changed, the rules that differ from the last read kept, null where none was. Exit 0; 2 a usage error.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { REPO_NAME } from '@cedarloom/contracts/names';
import type { BranchRules, RepositorySetting, RepositorySettings, Ruleset } from '@cedarloom/contracts/tracker';
import { refWarnings, rulesCovering } from '@cedarloom/contracts/tracker-rules';
import { budget } from '@cedarloom/providers/registry';
import { printableJson } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';
import { learnedBranchRules, refreshedBranchRules } from './branch-rules.mts';
import { message, namesOf, repositoryOf } from './common.mts';

type BranchRule = 'pull' | 'checks' | 'force' | 'deletion';
// The rules compared, by their names at each host, branch and tag apart; unread: what the provider's reads cannot show.
type Choice = 'signedCommits' | 'resolvedThreads' | 'queue';
type Names = { branch: Partial<Record<BranchRule, string>>; tag?: Record<string, string>; settings?: Partial<Record<RepositorySetting, string>>; optional: Partial<Record<Choice, string>>; unread: string[] };
const GITEA: Names = { branch: { pull: 'Disable push', checks: 'Enable status check', force: 'no force push', deletion: 'a branch protection rule' }, optional: { signedCommits: 'Require signed commits' }, unread: ['the protected tags'] };
const HOSTS: Record<string, Names> = {
  github: {
    branch: { pull: 'Require a pull request before merging (in a ruleset)', checks: 'Require status checks to pass', force: 'Block force pushes', deletion: 'Restrict deletions' },
    tag: { creation: 'Restrict creations (first put the app that releases on the bypass list)' },
    settings: {
      immutableReleases: 'Enable release immutability', autoMerge: 'Allow auto-merge', deleteMergedBranches: 'Automatically delete head branches',
      dependencyAlerts: 'Dependabot alerts', dependencyUpdates: 'Dependabot security updates', secretScanning: 'Secret Protection (secret scanning)', pushProtection: 'Push protection',
      pinnedActions: 'Require actions to be pinned to a full-length commit SHA', limitedEnvironments: 'Deployment branches and tags limited in each environment', keptIssues: 'Allow members to delete issues: off (in the organization)',
    },
    optional: { signedCommits: 'Require signed commits', resolvedThreads: 'Require conversation resolution before merging', queue: 'Require merge queue' },
    unread: [],
  },
  gitlab: { branch: { pull: 'Allowed to push and merge: No one', force: 'Allowed to force push: off', deletion: 'a protected branch' }, tag: { update: 'a protected tag' }, settings: { mergeNeedsPipeline: 'Pipelines must succeed' }, optional: { signedCommits: 'Reject unsigned commits', resolvedThreads: 'All threads must be resolved', queue: 'Enable merge trains' }, unread: [] },
  gitea: GITEA,
  forgejo: GITEA,
  azure: { branch: { pull: 'a required branch policy', checks: 'Build validation' }, optional: { resolvedThreads: 'Check for comment resolution' }, unread: ['the permissions Force push, Create tag, Bypass policies and Edit policies'] },
};

// Whether a branch requires a check before a merge, by its rules, or on GitLab by a setting of the repository; null where the login may not read that setting.
export const requiresCheck = (host: string, rules: BranchRules, settings: () => RepositorySettings): boolean | null =>
  (HOSTS[host]?.branch.checks ? rules.requiredChecks.length > 0 || rules.other.includes('workflows') : settings().mergeNeedsPipeline ?? null);

export type Compared = { branch: string; guarded: boolean; missing: string[]; unread: string[]; uncertain: string[]; bypassed: string[]; unbound: string[]; optional: string[]; checked: boolean | null; refs: ReturnType<typeof refWarnings> };
export function compared(host: string, facts: { repo: string; branch: string; rules: BranchRules; rulesets: Ruleset[]; tag: string | null; stable: boolean; settings: RepositorySettings }): Compared {
  const { repo, branch, rules, rulesets, tag, stable, settings } = facts, names = HOSTS[host];
  if (!names) throw new Error(`no list of the rules of ${host}`);
  // A branch rule the login may bypass is there, and bypassed names its source; one of a tag protects nothing from this login.
  const checked = requiresCheck(host, rules, () => settings), types = rulesCovering(rulesets.map((r) => ({ ...r, bypassed: false })), branch, 'branch', `refs/heads/${branch}`);
  const has: Record<BranchRule, boolean> = {
    // Azure DevOps takes a change by a pull request alone once any policy is required.
    // Classic protection's approvals need one too; GitLab's bind a merge request alone.
    pull: types.has('pull_request') || (host === 'github' && rules.approvals > 0) || (host === 'azure' && types.size > 0),
    checks: checked === true,
    force: rules.noForcePush,
    deletion: rules.noDeletion,
  };
  const listed = Object.entries(names.branch) as [BranchRule, string][];
  const onTag = names.tag && tag !== null ? rulesCovering(rulesets, branch, 'tag', `refs/tags/${tag}`) : undefined;
  const lacking = listed.flatMap(([rule, name]) => (has[rule] ? [] : [`${branch}: ${name}`]));
  // The one source of a branch's protection a login may see nothing of.
  const hidden = rules.unread.includes('classic branch protection');
  const set = Object.entries(names.settings ?? {}) as [RepositorySetting, string][], unshown = set.flatMap(([setting, name]) => (settings[setting] === null ? [name] : []));
  return {
    branch,
    guarded: listed.some(([rule]) => has[rule]) || hidden,
    missing: [
      ...(hidden ? [] : lacking),
      ...(onTag ? Object.entries(names.tag ?? {}).flatMap(([rule, name]) => (onTag.has(rule) ? [] : [`the release tag ${tag}: ${name}`])) : []),
      ...set.flatMap(([setting, name]) => (settings[setting] === false ? [`the settings: ${name}`] : [])),
    ],
    unread: [...rules.unread, ...names.unread, ...(unshown.length ? [`the settings administrators alone see (${unshown.join(', ')})`] : [])],
    uncertain: hidden ? lacking : [],
    bypassed: rules.bypassed,
    unbound: host === 'github' ? rules.requiredChecks.filter((check) => !rules.bound.some((b) => b.check === check)) : [],
    // With a source unread, a rule not found may be there.
    optional: rules.unread.length ? [] : (Object.entries(names.optional) as [Choice, string][]).flatMap(([rule, name]) => (rules[rule] ? [] : [name])),
    checked,
    refs: host === 'github' ? refWarnings({ repo, defaultBranch: branch, rulesets, stable, tag: tag ?? undefined }) : {},
  };
}

const once = <T,>(read: () => T) => { let kept: { value: T } | undefined; return () => (kept ??= { value: read() }).value; };
// What is read of a repository, in parts that need nothing of each other, the one of the most calls first; one that failed is read again
// when asked for again.
function partsOf(repo: string) {
  const provider = repositoryOf(repo), host = namesOf(repo).repository;
  // The rules count as read when their first call went out, so what the watcher learned or read since stays.
  const now = Date.now();
  return {
    settings: once(() => provider.repositorySettings(repo)),
    rules: once(() => {
      const branch = provider.repository(repo).defaultBranch, login = provider.login();
      const read = refreshedBranchRules(provider, login, repo, branch, now);
      return { branch, ...read, learned: learnedBranchRules(provider, login, repo, branch) };
    }),
    rulesets: once(() => provider.rulesets(repo)),
    tag: once(() => provider.latestRelease(repo)),
    stable: once(() => host === 'github' && provider.branchHead(repo, 'stable') !== null),
  };
}
// The line also has rules, the rules of the default branch as the host gives them, and learned, those a refused merge named, both for
// cedarloom project --branch-rules.
function read(repo: string, parts: ReturnType<typeof partsOf>) {
  const provider = repositoryOf(repo), host = namesOf(repo).repository;
  // First, as its error names a repository that is gone and a plan without rulesets.
  const rulesets = parts.rulesets();
  const { branch, rules, changed, learned } = parts.rules();
  const facts = { repo, branch, rules, rulesets, tag: parts.tag(), stable: parts.stable(), settings: parts.settings() };
  return { ...compared(host, facts), pages: { rules: provider.webUrl(repo, { kind: 'rules' }), settings: provider.webUrl(repo, { kind: 'settings' }) }, changed, rules, learned };
}
function print(repos: string[]) {
  const listed = repos.map((repo) => ({ repo, parts: once(() => partsOf(repo)) }));
  // GitHub's parts side by side, the longest of every repository first, so none is left alone at the end; what is not read by then, and
  // another provider's, is read in its turn below.
  const onGithub = listed.filter(({ repo }) => { try { return namesOf(repo).repository === 'github'; } catch { return false; } }).map(({ repo, parts }) => Object.values(parts()).map((reads) => ({ repo, reads })));
  const asks = (onGithub[0] ?? []).flatMap((_part, i) => onGithub.flatMap((parts) => parts[i] ?? []));
  let slow = new Set<string>();
  try { slow = budget.ahead.read(asks); } catch { budget.ahead.clear(); }
  // A slow repository last, so it holds back no line of another here.
  for (const { repo, parts } of [...listed.filter((l) => !slow.has(l.repo)), ...listed.filter((l) => slow.has(l.repo))]) {
    let found: object;
    try { found = read(repo, parts()); } catch (e) { found = { why: message(e) }; }
    console.log(printableJson({ repo, ...found }));
  }
}
// The repositories read ahead at once: few, so an answer is still fresh in its turn.
const GROUP = 10;
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const repos = process.argv.slice(2);
  if (!repos.length || !repos.every((repo) => REPO_NAME.test(repo))) {
    console.error('usage: node host-rules.mts <owner/repo>...');
    process.exitCode = 2;
  } else for (let i = 0; i < repos.length; i += GROUP) print(repos.slice(i, i + GROUP));
}
