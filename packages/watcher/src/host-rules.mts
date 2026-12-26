// Compares the rules a repository's host has on its default branch and its newest release's tag, and the repository's settings, with those CedarLoom relies on, for
// cedarloom doctor. It reads the host whatever branch-rules.json keeps, keeps that read (branch-rules.mts), and changes nothing at the host.
// Usage: node host-rules.mts [--offers] <owner/repo>...
// Prints one JSON document per repository, each on its line once it is read: repo, and why where the read failed, else branch, the default branch; guarded, whether a rule compared protects it or a rule source this login may not read could; missing, the rules not found, by
// their names at the host; unread, what this login or this provider's read does not show; uncertain, the branch rules not found that a source this login may not read could hold; bypassed, the rule sources this login may
// always bypass; unbound, the required checks of a GitHub branch that are bound to no app, so any app or commit status may report them; optional, the rules of the default branch it has not that are the owner's choice; checked, whether that branch requires a check, null unread; refs, the lines on a GitHub release tag
// and branch stable no ruleset protects (refWarnings), which missing leaves out; pages, the host's settings pages of its rules and its other settings; noPlan, the settings the repository's plan does not offer; identity, what keeps the login that acts from pushing
// commits the host takes; creation, why the rule on creating release tags would stop the next release, where it is missing; changed, the rules that differ from the last read kept, null where none was. --offers adds offers, for cedarloom setup: each missing rule by its names, with the
// request that sets it (change), or why CedarLoom does not offer it (why); one for each check to choose from (check); and approval, on GitHub,
// the same of the rule that asks for the owner's approval, where the branch lacks it. Exit 0; 2 a usage error.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { REPO_NAME } from '@cedarloom/contracts/names';
import type { BranchRules, HostRule, Identity, RepositoryProvider, RepositorySetting, RepositorySettings, RuleOffer, Ruleset, RuleTarget } from '@cedarloom/contracts/tracker';
import { refWarnings, rulesCovering } from '@cedarloom/contracts/tracker-rules';
import { budget } from '@cedarloom/providers/registry';
import { printableJson } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';
import { learnedBranchRules, refreshedBranchRules } from './branch-rules.mts';
import { message, namesOf, repositoryOf } from './common.mts';
import { signingGap } from './signing.mts';

type BranchRule = 'pull' | 'checks' | 'force' | 'deletion' | 'reviewers';
// The rules compared, by their names at each host, branch and tag apart; unread: what the provider's reads cannot show; byHand: what of
// it setup names with the reason it sets none.
type Choice = 'signedCommits' | 'resolvedThreads' | 'queue' | 'approvals' | 'codeOwners';
type Names = { branch: Partial<Record<BranchRule, string>>; tag?: Record<string, string>; settings?: Partial<Record<RepositorySetting, string>>; optional: Partial<Record<Choice, string>>; unread: string[]; byHand?: { names: string[]; why: string } };
const GITEA: Names = { branch: { pull: 'Disable push', checks: 'Enable status check', force: 'no force push', deletion: 'a branch protection rule' }, tag: { update: 'a protected tag' }, optional: { signedCommits: 'Require signed commits' }, unread: [] };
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
  gitlab: { branch: { pull: 'Allowed to push and merge: No one', force: 'Allowed to force push: off', deletion: 'a protected branch' }, tag: { update: 'a protected tag' }, settings: { mergeNeedsPipeline: 'Pipelines must succeed' }, optional: { approvals: 'Approvals required (Premium)', codeOwners: 'Require approval from code owners (Premium)', signedCommits: 'Reject unsigned commits (Premium)', resolvedThreads: 'All threads must be resolved', queue: 'Enable merge trains (Premium)' }, unread: [] },
  gitea: GITEA,
  forgejo: { ...GITEA, unread: [...GITEA.unread, 'the repositories the token is limited to'] },
  azure: { branch: { pull: 'a required branch policy', checks: 'Build validation', reviewers: 'Require a minimum number of reviewers' }, optional: { resolvedThreads: 'Check for comment resolution' }, unread: ['the permissions Force push, Create tag, Bypass policies and Edit policies', 'whether authors may approve their own changes'], byHand: { names: ['the permissions Force push, Create tag, Bypass policies and Edit policies'], why: 'each is held by users and groups, a Deny wins over every Allow, and the wrong one locks people out, so set them on the Security page of the branch or repository' } },
};

// Whether a branch requires a check before a merge, by its rules, or on GitLab by a setting of the repository; null where the login may not read that setting.
export const requiresCheck = (host: string, rules: BranchRules, settings: () => RepositorySettings): boolean | null =>
  (HOSTS[host]?.branch.checks ? rules.requiredChecks.length > 0 || rules.other.includes('workflows') : pipeline(settings().mergeNeedsPipeline));
const pipeline = (needed: RepositorySettings['mergeNeedsPipeline']) => (typeof needed === 'boolean' ? needed : null);

export type Compared = { branch: string; guarded: boolean; missing: string[]; unread: string[]; uncertain: string[]; bypassed: string[]; unbound: string[]; optional: string[]; checked: boolean | null; refs: ReturnType<typeof refWarnings>; noPlan: string[]; lacks: { rule: HostRule; name: string }[] };
// Who is on the bypass list of the active rulesets of target that cover ref, by kind and id; null where the login may not read one.
function bypassers(rulesets: Ruleset[], branch: string, target: 'branch' | 'tag', ref: string): string[] | null {
  const lists = rulesets.filter((r) => rulesCovering([{ ...r, bypassed: false }], branch, target, ref).size).map((r) => r.bypass);
  if (lists.includes(null)) return null;
  // An app may release, so of a tag's list only a person, a role, a team or a key counts.
  return [...new Set(lists.flatMap((list) => list ?? []).filter((a) => target === 'branch' || a.kind !== 'Integration').map((a) => `${a.kind}${a.id === null ? '' : ` ${a.id}`}`))];
}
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
    reviewers: rules.approvals > 0,
  };
  const listed = Object.entries(names.branch) as [BranchRule, string][];
  const tagsUnread = rulesets.some((r) => r.target === 'tag' && r.unread);
  const onTag = names.tag && tag !== null && !tagsUnread ? rulesCovering(rulesets, branch, 'tag', `refs/tags/${tag}`) : undefined;
  const lacking = listed.flatMap(([rule, name]) => (has[rule] ? [] : [{ rule, name: `${branch}: ${name}` }]));
  // The one source of a branch's protection a login may see nothing of.
  const hidden = rules.unread.includes('classic branch protection');
  const set = Object.entries(names.settings ?? {}) as [RepositorySetting, string][], unshown = set.flatMap(([setting, name]) => (settings[setting] === null ? [name] : []));
  const named = (list: { name: string }[]) => list.map(({ name }) => name);
  const tagRules = onTag ? Object.entries(names.tag ?? {}).flatMap(([rule, name]) => (onTag.has(rule) ? [] : [{ rule: rule === 'creation' ? 'tagCreation' as const : 'tagUpdate' as const, name: `the release tag ${tag}: ${name}` }])) : [];
  const off = set.flatMap(([setting, name]) => (settings[setting] === false ? [{ rule: setting, name: `the settings: ${name}` }] : []));
  const onList = (['branch', 'tag'] as const).map((target) => (target === 'tag' && tag === null ? [] : bypassers(rulesets, branch, target, target === 'tag' ? `refs/tags/${tag}` : `refs/heads/${branch}`)));
  const [ofBranch, ofTag] = onList;
  // A protection's own gaps count where it covers the branch.
  const over = rulesets.filter((r) => r.target === 'tag' || rulesCovering([{ ...r, bypassed: false }], branch, 'branch', `refs/heads/${branch}`).size > 0);
  const refs = host === 'github' ? refWarnings({ repo, defaultBranch: branch, rulesets, stable, tag: tag ?? undefined }) : {};
  const moved = refs.tag === undefined || !onTag ? [] : ([['update', 'tagUpdate', 'Restrict updates'], ['deletion', 'tagDeletion', 'Restrict deletions']] as const).flatMap(([type, rule, name]) => (onTag.has(type) ? [] : [{ rule, name: `the release tag ${tag}: ${name}` }]));
  return {
    branch,
    guarded: listed.some(([rule]) => has[rule]) || hidden,
    missing: [
      ...(hidden ? [] : named(lacking)),
      ...(ofBranch?.length ? [`${branch}: an empty bypass list (now ${ofBranch.join(', ')})`] : []),
      ...(over.some((r) => r.barred) ? [`${branch}: this login on the merge allowlist`] : []),
      ...named(tagRules),
      ...(ofTag?.length ? [`the release tag ${tag}: no person on the bypass list (now ${ofTag.join(', ')})`] : []),
      ...named(off),
    ],
    unread: [...rules.unread, ...names.unread, ...new Set(over.flatMap((r) => r.unread ?? [])), ...(unshown.length ? [`the settings administrators alone see (${unshown.join(', ')})`] : []), ...(onList.includes(null) ? ['the bypass lists of the rulesets'] : [])],
    uncertain: hidden ? named(lacking) : [],
    bypassed: rules.bypassed,
    unbound: host === 'github' ? rules.requiredChecks.filter((check) => !rules.bound.some((b) => b.check === check)) : [],
    // With a source unread, a rule not found may be there.
    optional: rules.unread.length ? [] : (Object.entries(names.optional) as [Choice, string][]).flatMap(([rule, name]) => (rules[rule] ? [] : [name])),
    checked,
    refs,
    noPlan: set.flatMap(([setting, name]) => (settings[setting] === 'plan' ? [name] : [])),
    // What a source this login may not read could hold is not offered, as it may be there.
    lacks: [...(hidden ? [] : lacking), ...moved, ...tagRules, ...off],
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
      const branch = provider.repository(repo).defaultBranch;
      // An app's installation token has no login, by which a read is kept, so its rules are read and not kept.
      let login: string | undefined;
      try { login = provider.login(); } catch (e) { if (!/not accessible by integration/.test(message(e))) throw e; }
      if (login === undefined) return { branch, rules: provider.branchRules(repo, branch), changed: null, learned: {} };
      const read = refreshedBranchRules(provider, login, repo, branch, now);
      return { branch, ...read, learned: learnedBranchRules(provider, login, repo, branch) };
    }),
    rulesets: once(() => provider.rulesets(repo)),
    tag: once(() => provider.latestRelease(repo)),
    identity: once(() => provider.identity(repo, false)),
    stable: once(() => host === 'github' && provider.branchHead(repo, 'stable') !== null),
  };
}
// What keeps the commits who pushes to repo from its host: no right to push, or no signature the host verifies where signed is on.
export function identityGaps(who: Identity | null, signed: boolean, gap = signingGap): { missing: string[]; unread: string[] } {
  if (!who) return { missing: [], unread: [] };
  const unsigned = signed ? gap(who) : null;
  return {
    missing: [...(who.push === false ? ['it may not push here: its token needs Contents write'] : []), ...(unsigned === null ? [] : [`signed commits are required, and ${unsigned}`])],
    unread: who.push === null ? ['whether the token has Contents write'] : [],
  };
}
export type Offer = { names: string[]; check?: string } & Exclude<RuleOffer, { pick: unknown }>;
// The offers for lacks: a request that sets several rules is one offer, and a check to require is one for each the host lists itself, else
// for each that recent pull requests ended with, the last with the choice of the owner.
export function offersOf(provider: Pick<RepositoryProvider, 'ruleOffer' | 'recentPullRequestChecks'>, repo: string, lacks: Compared['lacks'], target: RuleTarget): Offer[] {
  const offers: Offer[] = [];
  for (const { rule, name } of lacks) {
    let own: RuleOffer | undefined;
    if (rule === 'checks') try { own = provider.ruleOffer(repo, rule, target); } catch (e) { own = { why: `its request could not be made: ${message(e)}` }; }
    if (own && 'pick' in own) { offers.push(...own.pick.map((p) => ({ names: [name], ...p }))); continue; }
    const checks = rule === 'checks' ? [...new Map(provider.recentPullRequestChecks(repo).filter((c) => c.name && c.conclusion === 'SUCCESS').map((c) => [`${c.name} ${c.appId ?? ''}`, { name: c.name, app: c.appId ?? null }])).values()] : [];
    for (const check of checks.length ? checks : [undefined]) {
      let offer: RuleOffer;
      try { offer = provider.ruleOffer(repo, rule, { ...target, ...(check ? { check } : {}) }); } catch (e) { offer = { why: `its request could not be made: ${message(e)}` }; }
      const same = offers.find((o) => 'change' in o && 'change' in offer && isDeepStrictEqual(o.change, offer.change));
      if (same) same.names.push(name);
      else if (!('pick' in offer)) offers.push({ names: [name], ...(check ? { check: check.name } : {}), ...offer });
    }
  }
  return offers;
}
// The line also has rules, the rules of the default branch as the host gives them, and learned, those a refused merge named, both for
// cedarloom project --branch-rules.
function read(repo: string, parts: ReturnType<typeof partsOf>, withOffers: boolean) {
  const provider = repositoryOf(repo), host = namesOf(repo).repository;
  // First, as its error names a repository that is gone and a plan without rulesets.
  const rulesets = parts.rulesets();
  const { branch, rules, changed, learned } = parts.rules();
  const facts = { repo, branch, rules, rulesets, tag: parts.tag(), stable: parts.stable(), settings: parts.settings() };
  const { lacks, ...found } = compared(host, facts), target = { branch, tag: facts.tag };
  const gaps = identityGaps(rules.signedCommits ? provider.identity(repo, true) : parts.identity(), rules.signedCommits);
  const creation = lacks.some(({ rule }) => rule === 'tagCreation') ? provider.ruleOffer(repo, 'tagCreation', target) : undefined;
  // Only an administrator sets a rule.
  const byHand = HOSTS[host]?.byHand;
  const offers = !withOffers ? {} : { offers: [...(provider.repository(repo).admin ? offersOf(provider, repo, lacks, target) : lacks.map(({ name }): Offer => ({ names: [name], why: 'this login is no administrator of the repository' }))), ...(byHand ? [byHand] : [])] };
  const asked = rules.approvals > 0 && rules.staleApprovals && rules.codeOwners, one = `${branch}: one approval by a code owner, which a push drops`;
  const approval = !withOffers || host !== 'github' || asked ? {} : { approval: provider.repository(repo).admin ? offersOf(provider, repo, [{ rule: 'approval', name: one }], target)[0] : { names: [one], why: 'this login is no administrator of the repository' } satisfies Offer };
  return { ...found, ...approval, unread: [...found.unread, ...gaps.unread], identity: gaps.missing, ...(creation && 'why' in creation ? { creation: creation.why } : {}), ...offers, pages: { rules: provider.webUrl(repo, { kind: 'rules' }), settings: provider.webUrl(repo, { kind: 'settings' }) }, changed, rules, learned };
}
function print(repos: string[], withOffers: boolean) {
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
    try { found = read(repo, parts(), withOffers); } catch (e) { found = { why: message(e) }; }
    console.log(printableJson({ repo, ...found }));
  }
}
// The repositories read ahead at once: few, so an answer is still fresh in its turn.
const GROUP = 10;
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [first] = process.argv.slice(2), withOffers = first === '--offers', repos = process.argv.slice(withOffers ? 3 : 2);
  if (!repos.length || !repos.every((repo) => REPO_NAME.test(repo))) {
    console.error('usage: node host-rules.mts [--offers] <owner/repo>...');
    process.exitCode = 2;
  } else for (let i = 0; i < repos.length; i += GROUP) print(repos.slice(i, i + GROUP), withOffers);
}
