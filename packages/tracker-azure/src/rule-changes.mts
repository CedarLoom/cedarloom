// The rules cedarloom setup offers to set on Azure DevOps, each as the one branch policy that sets it
// (https://learn.microsoft.com/en-us/rest/api/azure/devops/policy/configurations/create?view=azure-devops-rest-7.1).
import type { RepositoryProvider } from '@cedarloom/contracts/tracker';
import { type HostRule, ownPath, type RuleChange, type RuleOffer } from '@cedarloom/contracts/tracker-rules';
import { API_VERSION, type AzureApi, type AzurePolicyConfig, targetOf } from './repository-api.mts';

// The types of policy an offer makes, by the rule each sets.
const TYPES = {
  pull: { id: 'c6a1889d-b943-4856-b76f-9e46bb6b0df2', displayName: 'Comment requirements' },
  reviewers: { id: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd', displayName: 'Minimum number of reviewers' },
  checks: { id: '0609b952-1397-4640-95ec-e00a01b2c241', displayName: 'Build' },
} as const satisfies Partial<Record<HostRule, { id: string; displayName: string }>>;
type Offered = keyof typeof TYPES;
const isOffered = (rule: HostRule): rule is Offered => Object.hasOwn(TYPES, rule);

type Scope = { repositoryId?: unknown }[];

// covering: the policies whose scope covers a branch, those that are off or optional too.
export const azureRuleChanges = ({ reqJson, getRepoMeta }: AzureApi, covering: (repo: string, branch: string) => AzurePolicyConfig[]): Pick<RepositoryProvider, 'ruleOffer' | 'applyRuleChange' | 'identity'> => {
  const policies = (repo: string) => `${targetOf(repo).projectApi}/policy/configurations`;
  return {
    ruleOffer: (repo, rule, { branch }): RuleOffer => {
      if (!isOffered(rule)) return { why: 'CedarLoom does not set it on Azure DevOps' };
      const type = TYPES[rule];
      // A second policy of the type beside one that is off or optional would leave two to keep in step.
      if (covering(repo, branch).some((p) => p.type?.id?.toLowerCase() === type.id)) return { why: `a policy "${type.displayName}" covers the branch already and is off or optional, and whether to require it is yours to say` };
      const policy = (settings: Record<string, unknown>): RuleChange => ({
        method: 'POST', path: policies(repo),
        body: { isEnabled: true, isBlocking: true, type, settings: { ...settings, scope: [{ repositoryId: getRepoMeta(repo).id, refName: `refs/heads/${branch}`, matchKind: 'Exact' }] } },
      });
      if (rule === 'pull') return { change: policy({}) };
      if (rule === 'reviewers') return { change: policy({ minimumApproverCount: 1, creatorVoteCounts: false }) };
      // A pull request shows no build before a policy asks for one, so the choice is of the repository's pipelines.
      const pipelines = reqJson<{ value?: { id: number; name: string; queueStatus?: string }[] }>('GET', `${targetOf(repo).projectApi}/build/definitions?repositoryId=${encodeURIComponent(getRepoMeta(repo).id)}&repositoryType=TfsGit&api-version=${API_VERSION}`).value ?? [];
      const on = pipelines.filter((p) => (p.queueStatus ?? 'enabled').toLowerCase() === 'enabled');
      // The times are those the host's own form proposes: a build on each push, good for 12 hours once the branch moves.
      return on.length ? { pick: on.map(({ id, name }) => ({ check: name, change: policy({ buildDefinitionId: id, displayName: name, queueOnSourceUpdateOnly: true, manualQueueOnly: false, validDuration: 720 }) })) } : { why: 'the repository has no enabled pipeline to require' };
    },
    applyRuleChange: (repo, change) => {
      // A project's policies share one path, so the scope tells whose branch the policy is for.
      const scope = (change.body['settings'] as { scope?: Scope } | undefined)?.scope;
      if (change.method !== 'POST' || change.path !== policies(repo) || !Array.isArray(scope) || !scope.length || scope.some((s) => s.repositoryId !== getRepoMeta(repo).id)) throw new Error(`refused: the change is no new policy of ${repo} alone`);
      reqJson('POST', `${ownPath(change, policies(repo))}?api-version=${API_VERSION}`, { body: change.body });
    },
    identity: () => null,
  };
};
