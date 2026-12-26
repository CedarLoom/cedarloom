// The approval the watcher gives under the owner's login (docs/providers/sandbox.md#your-approval): of a pull request the owner's GitHub
// App opened, where the user config lets the watcher (approvingApp) and the base asks for one approval, which a push drops. It approves in
// place of a merge that nothing else holds (merge), and a later poll merges it by the same checks.
import { approvingApp } from '@cedarloom/config/config';
import { type BranchRules } from '@cedarloom/contracts/tracker';
import { inForce, type OwnBranchRules } from '@cedarloom/contracts/tracker-rules';
import { escaped } from '@cedarloom/shared/child';
import { authorLogin } from '@cedarloom/shared/precheck';
import { agentPost } from '@cedarloom/shared/thread';
import { labelsOf, message, note, ownerLabel, repositoryOf, uncut } from '../common.mts';
import type { PullPoll } from '../poll/pull-poll.mts';
import { isOwnAuthor, type Pr } from '../records/pull-request.mts';

// threads: whether the base also asks for resolved review threads.
export type Approvable = { threads: boolean };
const judged = new WeakMap<Pr, Approvable | null>();
// Whether only an approval the watcher may give can be what the host still asks of pr for a merge, judged once a poll; null where not. A
// base that keeps an approval over a push gets none, as an agent's next push would merge by it; nor does one that asks for a second
// approval or a team's, which others give. An approval of this head by the watcher's login that did not count is not given again.
export function approvable({ r: { repo, poll, cfg, repoBot, rulesOf, ownOf }, pr }: Pick<PullPoll, 'r' | 'pr'>): Approvable | null {
  const known = judged.get(pr);
  if (known !== undefined) return known;
  const read = (): Approvable | null => {
    if (!approvingApp(cfg) || !poll.self || !repoBot || !isOwnAuthor(pr.author?.login, '', repoBot)) return null;
    if (pr.isDraft || pr.isCrossRepository || pr.mergeStateStatus !== 'BLOCKED' || pr.reviewDecision !== 'REVIEW_REQUIRED') return null;
    let host: BranchRules, own: OwnBranchRules;
    try { [host, own] = [rulesOf(pr.baseRefName, true), ownOf(pr.baseRefName)]; } catch (e) {
      note(poll, `${repo}#${pr.number} approval`, `not given, as the rules of ${pr.baseRefName} were not read: ${message(e)}`, 'warn');
      return null;
    }
    const rules = inForce(host, own);
    if (host.approvals !== 1 || rules.approvals !== 1 || !host.staleApprovals || rules.requiredReviewers.length) return null;
    const self = authorLogin(poll.self);
    return repositoryOf(repo).reviewersAt(repo, pr.number, pr.headRefOid).some((login) => authorLogin(login) === self) ? null : { threads: rules.resolvedThreads };
  };
  const found = read();
  judged.set(pr, found);
  return found;
}
// p as it stands once the watcher approved it, for the rules its base has beside the approval.
export const asApproved = ({ r, pr }: Pick<PullPoll, 'r' | 'pr'>): Pick<PullPoll, 'r' | 'pr'> => ({
  r: { ...r, ownOf: (branch) => { const { off, add: { approvals: _given, ...add } } = r.ownOf(branch); return { off, add }; } },
  pr: { ...pr, reviewDecision: 'APPROVED' },
});
// Approves head, which the caller judged as a merge, and says what happened. One the host refuses would fail on every poll: the owner takes it.
export function approve(repo: string, n: number, head: string): string {
  uncut();
  try {
    const given = repositoryOf(repo).approvePullRequest(repo, n, head, agentPost(`CedarLoom approves ${head} for you: \`autonomy.actions.merge\` and its merge grade let it merge. A new push needs a new approval.`));
    if (given === null) return `the approval of ${head} stands, though the head moved from it or was not read: its dismissal failed and is tried again`;
    return given ? `approved ${head}, merges on a later poll` : `not approved: the head moved from ${head}`;
  } catch (e) {
    const line = `not approved: ${escaped(String((e as { stderr?: string }).stderr || message(e)).replace(/\s+/g, ' ').trim().slice(0, 500))}; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, 'pull request', line);
    return line;
  }
}
// The lines of a poll that leave the approval of the head: it merges, or waits for its next poll, its queue or the host's merge state alone,
// as an approval that did not count there would else be given and taken back in turn.
const STANDS = /^(?:(?:approved|merged|queued|pending) |wait: (?:green, |in the merge queue of |merge state ))/;
// Takes back each approval the watcher gave pr but one of the head line (what the poll did, null for a skip or a failed step) leaves, so one whose
// dismissal failed is tried again at each poll.
export function takeBack({ r: { repo, poll, cfg }, pr }: Pick<PullPoll, 'r' | 'pr'>, line: string | null): void {
  if (!approvingApp(cfg) || !poll.self || !authorLogin(pr.author?.login).endsWith('[bot]') || line?.startsWith('merged ')) return;
  const stands = line !== null && STANDS.test(line) && pr.reviewDecision !== 'CHANGES_REQUESTED', at = `${repo}#${pr.number} approval`;
  try {
    const heads = repositoryOf(repo).dismissApprovals(repo, pr.number, poll.self, stands ? pr.headRefOid : null);
    if (heads.length) note(poll, at, `taken back, given for ${heads.join(', ')}`);
  } catch (e) { note(poll, at, `may still stand, as it was not taken back, tried again on the next poll: ${message(e)}`, 'warn'); }
}
