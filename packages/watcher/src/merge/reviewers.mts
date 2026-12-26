// The review requests of a pull request, and the logins that own its base.
import type { RequiredReviewer } from '@cedarloom/contracts/tracker';
import { keptBranchRules, loginAt } from '../branch-rules.mts';
import { COMMIT, labelsOf, message, note, type Poll, repositoryOf } from '../common.mts';
import type { Pr } from '../records/pull-request.mts';
import { changedOwners, codeOwners, reviewers, rulesetTeams, wantsReview } from './code-owners.mts';

// The code owners' logins of the CODEOWNERS file on the default branch: @login entries, and the members of @org/team entries. A
// team that cannot be read is left out and logged, so its members get no follow-up and no merge.
export function ownersOf(repo: string, found: { file: string; text: string } | undefined, poll: Poll): string[] {
  if (!found) return [];
  const { file } = found;
  const { logins, teams } = codeOwners(found.text);
  for (const [org, team] of teams) {
    try { logins.push(...repositoryOf(repo).teamMembers(org, team)); } catch (e) {
      note(poll, `${repo} ${file}`, `team @${org}/${team} left out: ${message(e)}`, 'warn');
    }
  }
  return logins;
}
// Requests the reviews pr needs to merge (wantsReview), once per head: the reviewers code-owners.mts reviewers picks, the code owners' and
// rules' teams only of the repository's own organization. With nobody but its author to ask it logs why, once per head, and posts nothing.
export function requestReviews(repo: string, pr: Pr, codeowners: { text: string } | undefined, poll: Poll) {
  const at = `${repo}#${pr.number}`;
  if (!wantsReview(pr, labelsOf(repo).needsHuman) || poll.reviewsAsked.get(at) === pr.headRefOid) return;
  if (!COMMIT.test(pr.headRefOid)) throw new Error('no head commit');
  // Set first: a request that fails is logged and not repeated on the next poll.
  poll.reviewsAsked.set(at, pr.headRefOid);
  const owner = (repo.split('/')[0] ?? '').toLowerCase();
  const files = repositoryOf(repo).pullRequestFiles(repo, pr.number);
  const coded = changedOwners(codeowners?.text ?? '', files);
  let account: { type: string; id: number } | undefined;
  const ownerAccount = () => (account ??= repositoryOf(repo).ownerAccount(repo));
  // A rules read that fails (a plan without rulesets, say) names no team, as for the signature rule.
  let required: RequiredReviewer[] = [];
  try { required = keptBranchRules(repositoryOf(repo), loginAt(repo, poll), repo, pr.baseRefName).requiredReviewers; } catch (e) {
    note(poll, `${at} rules`, `not read, taken as no required reviewers: ${message(e)}`, 'warn');
  }
  // A team that cannot be read is left out and logged, as in ownersOf.
  const ruled = rulesetTeams(required, files).flatMap((id) => {
    try { return [repositoryOf(repo).teamSlug(ownerAccount().id, id)]; } catch (e) {
      note(poll, `${at} team ${id}`, `left out: ${message(e)}`, 'warn');
      return [];
    }
  });
  const teams = [...coded.teams.filter(([org]) => org.toLowerCase() === owner).map(([, team]) => team), ...ruled];
  const requested = repositoryOf(repo).requestedReviewers(repo, pr.number);
  // Reviewed: an approval or change request of this head that stands; a comment, a dismissed review or one of an earlier head leaves its author to ask again.
  const reviewed = repositoryOf(repo).reviewersAt(repo, pr.number, pr.headRefOid);
  // An organization's admins include its owners; a user's repository has its owner alone.
  const fallback = () => ownerAccount().type === 'User' ? [owner] : repositoryOf(repo).admins(repo);
  const r = reviewers(pr, { owners: { logins: coded.logins, teams }, fallback, requested, reviewed });
  // Each reviewer's name for the log and its request.
  const asks: [string, { users: string[]; teams: string[] }][] = [...r.users.map((u): [string, { users: string[]; teams: string[] }] => [u, { users: [u], teams: [] }]), ...r.teams.map((t): [string, { users: string[]; teams: string[] }] => [`@${owner}/${t}`, { users: [], teams: [t] }])];
  if (asks.length) {
    const ask = (who: { users: string[]; teams: string[] }) => repositoryOf(repo).requestReviewers(repo, pr.number, who);
    // GitHub refuses the whole request for one reviewer it refuses (no access, say): then each goes on its own.
    let asked = asks.map(([name]) => name);
    const refused: string[] = [];
    try { ask({ users: r.users, teams: r.teams }); } catch {
      asked = [];
      for (const [name, who] of asks) try { ask(who); asked.push(name); } catch (e) { refused.push(`${name} (${message(e)})`); }
    }
    note(poll, `${at} reviews`, `at ${pr.headRefOid.slice(0, 7)}${asked.length ? ` review requested from ${asked.join(', ')}` : ''}${refused.length ? `; refused: ${refused.join(', ')}` : ''}`);
    // Every request refused (GitLab asks no group): the code owners' users, else the repository's owner or admins, are asked instead.
    if (!asked.length && refused.length) {
      const instead = reviewers(pr, { owners: { logins: coded.logins, teams: [] }, fallback, requested, reviewed }).users.filter((u) => !r.users.includes(u));
      if (instead.length) {
        try { ask({ users: instead, teams: [] }); note(poll, `${at} reviews`, `review requested from ${instead.join(', ')} instead`); } catch (e) { note(poll, `${at} reviews`, `refused: ${message(e)}`, 'warn'); }
      }
    }
  } else if (r.none) {
    note(poll, `${at} reviews`, `no review requested at ${pr.headRefOid.slice(0, 7)}: nobody but the author to ask`);
  }
}
