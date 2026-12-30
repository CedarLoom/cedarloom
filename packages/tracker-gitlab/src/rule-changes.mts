// The rules cedarloom setup offers to set on GitLab, each as the one request that sets it (https://docs.gitlab.com/api/protected_branches/,
// https://docs.gitlab.com/api/protected_tags/, https://docs.gitlab.com/api/projects/#edit-a-project).
import type { RepositoryProvider } from '@cedarloom/contracts/tracker';
import { ownPath, type RuleOffer, tagPattern } from '@cedarloom/contracts/tracker-rules';

type Api = { at: (repo: string) => string; send: <T>(method: string, endpoint: string, body: Record<string, unknown>) => T; protectedNames: (repo: string) => string[] };
const NOBODY = 0, MAINTAINER = 40;

export const gitlabRuleChanges = ({ at, send, protectedNames }: Api): Pick<RepositoryProvider, 'ruleOffer' | 'applyRuleChange' | 'identity'> => ({
  ruleOffer: (repo, rule, { branch, tag }): RuleOffer => {
    switch (rule) {
      case 'pull': case 'force': case 'deletion': {
        // The most permissive protection that covers a branch holds, so another one beside it would change nothing.
        const names = protectedNames(repo);
        if (!names.some((name) => name === branch || name.includes('*'))) return { change: { method: 'POST', path: `${at(repo)}/protected_branches`, body: { name: branch, push_access_level: NOBODY, merge_access_level: MAINTAINER, allow_force_push: false } } };
        if (rule === 'force' && names.includes(branch)) return { change: { method: 'PATCH', path: `${at(repo)}/protected_branches/${encodeURIComponent(branch)}`, body: { allow_force_push: false } } };
        return { why: 'a protection covers a branch already, and who may push there is yours to change' };
      }
      case 'tagUpdate': case 'tagDeletion': {
        const pattern = tag === null ? null : tagPattern(tag);
        return pattern === null ? { why: 'no release tag with a number names the pattern of the release tags' } : { change: { method: 'POST', path: `${at(repo)}/protected_tags`, body: { name: pattern, create_access_level: MAINTAINER } } };
      }
      case 'mergeNeedsPipeline': return { change: { method: 'PUT', path: at(repo), body: { only_allow_merge_if_pipeline_succeeds: true } } };
      default: return { why: 'CedarLoom does not set it on GitLab yet' };
    }
  },
  applyRuleChange: (repo, change) => { send(change.method, ownPath(change, at(repo)), change.body); },
  identity: () => null,
});
