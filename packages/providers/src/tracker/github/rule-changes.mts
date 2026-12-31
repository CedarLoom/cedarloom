// The rules cedarloom setup offers to set on GitHub, each as the one request that sets it, the send of such a request, and who the token
// acts as. A branch or tag rule becomes a ruleset of its own (https://docs.github.com/en/rest/repos/rules#create-a-repository-ruleset),
// so no ruleset the owner made changes and the owner can delete one rule alone.
import { RATE_LIMIT } from '@cedarloom/config/policy';
import type { RepositoryProvider, Run } from '@cedarloom/contracts/tracker';
import type { Identity } from '@cedarloom/contracts/tracker-accounts';
import { type HostRule, ownPath, type RuleChange, type RuleOffer, type RuleTarget, tagPattern } from '@cedarloom/contracts/tracker-rules';

type Rule = { type: string; parameters?: Record<string, unknown> };
type Actor = { actor_id: number; actor_type: 'Integration'; bypass_mode: 'always' };
const said = (e: unknown) => String((e as { stderr?: unknown }).stderr ?? (e as Error).message ?? '');
const PULL: Rule = { type: 'pull_request', parameters: { dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_approving_review_count: 0, required_review_thread_resolution: false } };
// One approval by an account that may write, which a push drops; a code owner's where CODEOWNERS names one for the file, as an App is none.
const APPROVAL: Rule = { type: 'pull_request', parameters: { ...PULL.parameters, dismiss_stale_reviews_on_push: true, require_code_owner_review: true, required_approving_review_count: 1 } };
// GitHub's own Actions app, which no ruleset takes on its bypass list.
const ACTIONS = 'github-actions[bot]';

type Facts = { admin: boolean; push: boolean; open: boolean; defaultBranch: string; org: string | null; autoMerge: boolean | null; deletes: boolean | null; security: Record<string, { status?: string } | undefined> | null };
// What GitHub's answer about repo itself says: one call for every part that takes some of it, so the reads ahead (read-ahead.mts) make it once.
export const repositoryFacts = (gh: (...args: string[]) => string, repo: string): Facts => {
  const out = gh('api', `repos/${repo}`, '--jq', '{admin: (.permissions.admin == true), push: (.permissions.push == true), open: (.visibility == "public"), defaultBranch: (.default_branch // ""), org: (if .owner.type == "Organization" then .owner.login else null end), autoMerge: .allow_auto_merge, deletes: .delete_branch_on_merge, security: .security_and_analysis}');
  if (!out.trim()) throw new Error(`GitHub gave an empty answer for the repository ${repo}`);
  return JSON.parse(out) as Facts;
};

export const githubRuleChanges = (run: Run): Pick<RepositoryProvider, 'ruleOffer' | 'applyRuleChange' | 'identity'> => {
  const gh = (...args: string[]) => run(args);
  const ruleset = (repo: string, name: string, target: 'branch' | 'tag', include: string, rule: Rule, bypass: Actor[] = []): RuleOffer => ({
    change: { method: 'POST', path: `repos/${repo}/rulesets`, body: { name: `CedarLoom: ${name}`, target, enforcement: 'active', bypass_actors: bypass, conditions: { ref_name: { include: [include], exclude: [] } }, rules: [rule] } },
  });
  const onBranch = (repo: string, name: string, rule: Rule) => ruleset(repo, name, 'branch', '~DEFAULT_BRANCH', rule);
  const onTags = (repo: string, name: string, type: string, tag: string | null, bypass?: Actor[]): RuleOffer => {
    const pattern = tag === null ? null : tagPattern(tag);
    return pattern === null ? { why: 'no release tag with a number names the pattern of the release tags' } : ruleset(repo, `${name} ${pattern}`, 'tag', `refs/tags/${pattern}`, { type }, bypass);
  };
  // The rule on creating release tags stops every release whose tag its bypass list does not let through, so it is offered only where the
  // newest release and each push of its tag were one app's.
  const creation = (repo: string, tag: string | null): RuleOffer => {
    if (tag === null) return { why: 'there is no release yet, which shows who creates the release tags' };
    const author = gh('api', `repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, '--jq', '.author.login // ""').trim();
    const pushers = gh('api', `repos/${repo}/actions/runs?event=push&branch=${encodeURIComponent(tag)}&per_page=100`, '--jq', '.workflow_runs[] | .actor.login // "an unknown account"').split('\n').filter(Boolean);
    const creators = [...new Set([author, ...pushers])];
    const people = creators.filter((login) => !login.endsWith('[bot]'));
    if (people.length) return { why: `the release ${tag} was made by ${people.map((p) => p || 'an unknown account').join(', ')}, no app, so the rule would stop the next release: let the release job create the tag as a GitHub App first` };
    if (creators.length > 1) return { why: `the release ${tag} was made by more than one app (${creators.join(', ')}), so the one that creates the tag is unknown` };
    if (author === ACTIONS) return { why: `the release job creates the tag ${tag} with the token of GitHub Actions, which no bypass list takes, so the rule would stop the next release: let it use a GitHub App first` };
    let app: number;
    // A private app is not shown to others.
    try { app = Number(gh('api', `apps/${encodeURIComponent(author.slice(0, -'[bot]'.length))}`, '--jq', '.id')); } catch (e) {
      if (!/HTTP 40[34]/.test(said(e)) || RATE_LIMIT.test(said(e))) throw e;
      return { why: `the app ${author}, which releases, cannot be read, so it cannot be put on the bypass list here` };
    }
    if (!Number.isSafeInteger(app) || app <= 0) return { why: `GitHub names no id of the app ${author}` };
    return onTags(repo, `only ${author} creates release tags`, 'creation', tag, [{ actor_id: app, actor_type: 'Integration', bypass_mode: 'always' }]);
  };
  // The request sends the policy on allowed actions as it is, since the endpoint takes it with the switch.
  const pinned = (repo: string): RuleOffer => {
    const now = JSON.parse(gh('api', `repos/${repo}/actions/permissions`, '--jq', '{enabled, allowed_actions}')) as { enabled: boolean; allowed_actions: string | null };
    if (!now.enabled) return { why: 'GitHub Actions is off for the repository' };
    return { change: { method: 'PUT', path: `repos/${repo}/actions/permissions`, body: { enabled: true, ...(now.allowed_actions === null ? {} : { allowed_actions: now.allowed_actions }), sha_pinning_required: true } } };
  };
  const set = (repo: string, body: Record<string, unknown>): RuleOffer => ({ change: { method: 'PATCH', path: `repos/${repo}`, body } });
  const security = (repo: string, feature: string) => set(repo, { security_and_analysis: { [feature]: { status: 'enabled' } } });
  const on = (repo: string, path: string): RuleOffer => ({ change: { method: 'PUT', path: `repos/${repo}/${path}`, body: {} } });
  const offers: Record<HostRule, (repo: string, target: RuleTarget) => RuleOffer> = {
    reviewers: () => ({ why: 'how many people must approve is yours to say' }),
    pull: (repo) => onBranch(repo, 'pull request needed', PULL),
    approval: (repo) => onBranch(repo, 'your approval needed', APPROVAL),
    checks: (repo, { check }) => (check ? onBranch(repo, `required check ${check.name}`, { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: check.name, ...(check.app === null ? {} : { integration_id: check.app }) }] } }) : { why: 'no recent pull request shows a check to require' }),
    force: (repo) => onBranch(repo, 'no force push', { type: 'non_fast_forward' }),
    deletion: (repo) => onBranch(repo, 'no deletion', { type: 'deletion' }),
    tagUpdate: (repo, { tag }) => onTags(repo, 'no moved release tag', 'update', tag),
    tagDeletion: (repo, { tag }) => onTags(repo, 'no deleted release tag', 'deletion', tag),
    tagCreation: (repo, { tag }) => creation(repo, tag),
    immutableReleases: (repo) => on(repo, 'immutable-releases'),
    autoMerge: (repo) => set(repo, { allow_auto_merge: true }),
    deleteMergedBranches: (repo) => set(repo, { delete_branch_on_merge: true }),
    dependencyAlerts: (repo) => on(repo, 'vulnerability-alerts'),
    dependencyUpdates: (repo) => on(repo, 'automated-security-fixes'),
    secretScanning: (repo) => security(repo, 'secret_scanning'),
    pushProtection: (repo) => security(repo, 'secret_scanning_push_protection'),
    pinnedActions: pinned,
    limitedEnvironments: () => ({ why: "a change through the API would drop an environment's reviewers and wait time, so set it on the page of each environment" }),
    keptIssues: () => ({ why: "GitHub's API does not set it: an owner of the organization does" }),
    mergeNeedsPipeline: () => ({ why: 'GitHub has no such setting' }),
  };
  return {
    ruleOffer: (repo, rule, target) => offers[rule](repo, target),
    applyRuleChange: (repo, change: RuleChange) => {
      run(['api', '--method', change.method, ownPath(change, `repos/${repo}`), '--input', '-'], JSON.stringify(change.body));
    },
    // A classic token names its scopes in a header of every answer, a fine-grained or app one has no such header.
    identity: (repo, keys): Identity => {
      let login: string | null = null, scopes: string[] | undefined;
      try {
        const out = gh('api', '-i', 'user', '--jq', '.login'), [head = '', ...rest] = out.split(/\r?\n\r?\n/);
        login = rest.join('\n').trim();
        scopes = /^x-oauth-scopes:(.*)$/im.exec(head)?.[1]?.split(',').map((s) => s.trim());
      } catch (e) {
        // An app's installation token has no user.
        if (!/Resource not accessible by integration/.test(said(e))) throw e;
      }
      const { push, open } = repositoryFacts(gh, repo);
      const list = (path: string, jq: string) => gh('api', '--paginate', path, '--jq', jq).split('\n').filter(Boolean);
      const user = login === null ? '' : `users/${encodeURIComponent(login)}`;
      return {
        login,
        push: scopes === undefined ? (login !== null && !push ? false : null) : push && (scopes.includes('repo') || (open && scopes.includes('public_repo'))),
        keys: !keys || login === null ? null : { ssh: list(`${user}/ssh_signing_keys`, '.[].key'), gpg: list(`${user}/gpg_keys`, '.[] | .key_id, .subkeys[]?.key_id') },
      };
    },
  };
};
