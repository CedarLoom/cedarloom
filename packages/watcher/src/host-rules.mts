// Compares the rules a repository's host has on its default branch and its newest release's tag with those CedarLoom relies on, for
// cedarloom doctor. It reads the host whatever branch-rules.json keeps, keeps that read (branch-rules.mts), and changes nothing at the host.
// Usage: node host-rules.mts <owner/repo>
// Prints one JSON document: branch, the default branch; guarded, whether a rule compared protects it or a rule source this login may not read could; missing, the rules not found, by
// their names at the host; unread, what this login or this provider's read does not show; uncertain, the branch rules not found that a source this login may not read could hold; bypassed, the rule sources this login may
// always bypass; changed, the rules that differ from the last read kept, null where none was. Exit 0; 1 a failed read; 2 a usage error.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { REPO_NAME } from '@cedarloom/contracts/names';
import type { BranchRules, Ruleset } from '@cedarloom/contracts/tracker';
import { rulesCovering } from '@cedarloom/contracts/tracker-rules';
import { printableJson } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';
import { refreshedBranchRules } from './branch-rules.mts';
import { message, namesOf, repositoryOf } from './common.mts';

type BranchRule = 'pull' | 'checks' | 'force' | 'deletion';
// The rules compared, by their names at each host, branch and tag apart; unread: what the provider's reads cannot show.
type Names = { branch: Partial<Record<BranchRule, string>>; tag?: Record<string, string>; unread: string[] };
const GITEA: Names = { branch: { pull: 'Disable push', checks: 'Enable status check', force: 'no force push', deletion: 'a branch protection rule' }, unread: ['the protected tags'] };
const HOSTS: Record<string, Names> = {
  github: {
    branch: { pull: 'Require a pull request before merging (in a ruleset)', checks: 'Require status checks to pass', force: 'Block force pushes', deletion: 'Restrict deletions' },
    tag: { update: 'Restrict updates', deletion: 'Restrict deletions', creation: 'Restrict creations (first put the app that releases on the bypass list)' },
    unread: [],
  },
  gitlab: { branch: { pull: 'Allowed to push and merge: No one', force: 'Allowed to force push: off', deletion: 'a protected branch' }, tag: { update: 'a protected tag' }, unread: ['Pipelines must succeed'] },
  gitea: GITEA,
  forgejo: GITEA,
  azure: { branch: { pull: 'a required branch policy', checks: 'Build validation' }, unread: ['the permissions Force push, Create tag, Bypass policies and Edit policies'] },
};

export type Compared = { branch: string; guarded: boolean; missing: string[]; unread: string[]; uncertain: string[]; bypassed: string[] };
export function compared(host: string, facts: { branch: string; rules: BranchRules; rulesets: Ruleset[]; tag: string | null }): Compared {
  const { branch, rules, rulesets, tag } = facts, names = HOSTS[host];
  if (!names) throw new Error(`no list of the rules of ${host}`);
  // A branch rule the login may bypass is there, and bypassed names its source; one of a tag protects nothing from this login.
  const types = rulesCovering(rulesets.map((r) => ({ ...r, bypassed: false })), branch, 'branch', `refs/heads/${branch}`);
  const has: Record<BranchRule, boolean> = {
    // Azure DevOps takes a change by a pull request alone once any policy is required.
    // Classic protection's approvals need one too; GitLab's bind a merge request alone.
    pull: types.has('pull_request') || (host === 'github' && rules.approvals > 0) || (host === 'azure' && types.size > 0),
    checks: rules.requiredChecks.length > 0,
    force: rules.noForcePush,
    deletion: rules.noDeletion,
  };
  const listed = Object.entries(names.branch) as [BranchRule, string][];
  const onTag = names.tag && tag !== null ? rulesCovering(rulesets, branch, 'tag', `refs/tags/${tag}`) : undefined;
  const lacking = listed.flatMap(([rule, name]) => (has[rule] ? [] : [`${branch}: ${name}`]));
  // The one source of a branch's protection a login may see nothing of.
  const hidden = rules.unread.includes('classic branch protection');
  return {
    branch,
    guarded: listed.some(([rule]) => has[rule]) || hidden,
    missing: [
      ...(hidden ? [] : lacking),
      ...(onTag ? Object.entries(names.tag ?? {}).flatMap(([rule, name]) => (onTag.has(rule) ? [] : [`the release tag ${tag}: ${name}`])) : []),
    ],
    unread: [...rules.unread, ...names.unread],
    uncertain: hidden ? lacking : [],
    bypassed: rules.bypassed,
  };
}

function read(repo: string) {
  const provider = repositoryOf(repo);
  // First, as its error names a repository that is gone and a plan without rulesets.
  const rulesets = provider.rulesets(repo);
  const branch = provider.repository(repo).defaultBranch;
  const { rules, changed } = refreshedBranchRules(provider, provider.login(), repo, branch);
  return { ...compared(namesOf(repo).repository, { branch, rules, rulesets, tag: provider.latestRelease(repo) }), changed };
}
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [repo, ...rest] = process.argv.slice(2);
  if (!repo || !REPO_NAME.test(repo) || rest.length) {
    console.error('usage: node host-rules.mts <owner/repo>');
    process.exitCode = 2;
  } else try { console.log(printableJson(read(repo), 2)); } catch (e) { console.error(message(e)); process.exitCode = 1; }
}
