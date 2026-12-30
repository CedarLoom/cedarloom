// The rules cedarloom setup offers to set on Gitea and Forgejo, each as the one request that sets it (repoCreateBranchProtection and
// repoEditBranchProtection of the API).
import type { RepositoryProvider } from '@cedarloom/contracts/tracker';
import { ownPath, type RuleChange, type RuleOffer } from '@cedarloom/contracts/tracker-rules';
import { type GiteaApi, repoPath } from './api.mts';

export const giteaRuleChanges = ({ send }: GiteaApi, protectedNames: (repo: string) => string[]): Pick<RepositoryProvider, 'ruleOffer' | 'applyRuleChange' | 'identity'> => ({
  ruleOffer: (repo, rule, { branch, check }): RuleOffer => {
    const path = `/repos/${repoPath(repo)}/branch_protections`, names = protectedNames(repo);
    // The protection of the branch's own name, changed where there is one. One by a pattern may hold other branches too.
    const protect = (body: Record<string, unknown>): RuleOffer => {
      if (names.includes(branch)) return { change: { method: 'PATCH', path: `${path}/${encodeURIComponent(branch)}`, body } satisfies RuleChange };
      if (names.some((name) => name.includes('*'))) return { why: 'a protection by a pattern exists, and which branches it is for is yours to say' };
      return { change: { method: 'POST', path, body: { rule_name: branch, enable_push: false, ...body } } };
    };
    switch (rule) {
      case 'pull': return protect({ enable_push: false });
      case 'force': return protect(names.includes(branch) ? { enable_force_push: false } : {});
      case 'deletion': return protect({});
      case 'checks': return check ? protect({ enable_status_check: true, status_check_contexts: [check.name] }) : { why: 'no recent pull request shows a check to require' };
      case 'tagUpdate': return { why: 'a protected tag needs the names of who may push release tags, and with none no release tag can be made, so set it on the Tags page of the settings' };
      default: return { why: 'CedarLoom does not set it here yet' };
    }
  },
  applyRuleChange: (repo, change) => { send(change.method, ownPath(change, `/repos/${repoPath(repo)}`), change.body); },
  identity: () => null,
});
