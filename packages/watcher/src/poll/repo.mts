// One repository as a poll reads it: its open pull requests, its use of its limits, its labels and the rules of its branches.
import type { LabelRole, Labels } from '@cedarloom/config/config';
import type { BranchRules } from '@cedarloom/contracts/tracker';
import { limitsOf } from '@cedarloom/shared/order';
import type { writers } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { keptBranchRules } from '../branch-rules.mts';
import { message, namesOf, note, type Poll, type Queued, type repoConfig, repositoryOf, trackerOf } from '../common.mts';
import { flowRunsOf } from '../records/flow-runs.mts';
import type { Pr } from '../records/pull-request.mts';
import type { RedBranch } from './default-branch.mts';
import type { SessionReads } from './sessions.mts';

// The labels the watcher creates in each repository it polls, by role, with their descriptions: those it sets and reads, with --force;
// and the label of an accepted plan item that is no ready spec, and uncapped, without it, so an owner's color and description stay.
const FORCED: [LabelRole, string][] = [['session', 'A session works on this pull request'], ['needsHuman', 'Waits for the owner'], ['fromBacklog', "A backlog run's plan: nothing changed. The owner accepts its items or closes it."], ['fromMaintain', "A maintain run's plan: nothing changed. The owner accepts its items or closes it."], ['planAccepted', 'The owner accepts the plan: its accepted items are filed as issues.']];
const KEPT: [LabelRole, string][] = [['plan', 'CedarLoom may read and plan the issue and ask on it; it does not start work.'], ['uncapped', 'Lifts the usage caps of this task when a writer adds it']];
export type RepoRead = NonNullable<ReturnType<typeof repoConfig>>;
type Scoped = Poll['scoped'] extends Map<string, infer S> ? S : never;
// One repository as this poll reads it, which each of its steps takes.
export type RepoPoll = Pick<RepoRead, 'base' | 'defaultHead' | 'codeowners' | 'providers' | 'cfg'> & {
  repo: string;
  poll: Poll;
  names: Labels;
  // Its open pull requests, oldest first, and its use of its own limits, by those of them the watcher's workers opened.
  prs: Pr[];
  scoped: Scoped;
  // Its issues in the owner's queue; whether its alerts and its ready issues are read this poll, and whether its config was.
  queued: Queued[];
  alertsDue: boolean;
  issuesDue: boolean;
  configRead: boolean;
  // Its clone, made or checked only once a worker starts or a merge lists its files.
  clone: () => string;
  writes: ReturnType<typeof writers>;
  owners: string[];
  // Its GitHub App's bot login, and whether a bot's pull request may be that App's while the login is not read.
  repoBot: string | null;
  appUnread: (pr: Pr) => boolean;
  mergers: string[];
  paused: boolean;
} & RedBranch & BranchReads & SessionReads & {
  // Whether a merge of this repository ran this poll, which moved the base; mergedNumbers leaves merged pull requests out of pulls.json.
  merged: boolean;
  // Whether a head of this repository got the base merged in this poll (merge/merge-pull.mts updateHead).
  updated: boolean;
  mergedNumbers: Set<number>;
};
// The open pull requests of repo, oldest first.
export function openPulls(repo: string, poll: Poll): Pr[] {
  // By this poll's count of them (readHeads): none costs no call, and a list of the count plus 10 one GraphQL point up to 49 asked, where 100 cost three
  // (GitHub prices a list by the number it asks for). A list the count leaves full, or one without a count, is read up to 200.
  const list = (limit: number): Pr[] => repositoryOf(repo).openPullRequestList(repo, limit);
  const count = poll.open?.get(repo.toLowerCase());
  const limit = count === undefined ? 200 : Math.min(200, count + 10);
  // The list the count query brought (readHeads), where it holds all of them.
  const listed = poll.lists?.get(repo.toLowerCase());
  let prs = count === 0 ? [] : listed && listed.prs.length < listed.asked ? listed.prs : list(limit);
  if (count && limit < 200 && prs.length === limit) prs = list(200);
  // shortcut: the newest 200 open pull requests only; page through gh api once a watched repository has more.
  if (prs.length === 200) note(poll, `${repo} pull requests`, 'only the newest 200 open pull requests are watched', 'warn');
  // Oldest first: the conflicts an owner's merge leaves are resolved in pull request order.
  prs.sort((a, b) => a.number - b.number);
  return prs;
}
// Counts repo's use of its own limits: the open pull requests the watcher's workers opened, and the branches of all.
export function countOpen(repo: string, prs: Pr[], poll: Poll): Scoped {
  // Only the pull requests the watcher's workers opened count toward maxOpenPullRequests and maxNeedsOwner: one a flow run's journal
  // holds, as its steps' jobs leave jobs.json while it is open, and one a regenerate job of jobs.json worked on.
  const worker = (pr: Pick<Pr, 'number' | 'headRefName' | 'isCrossRepository'>) => !pr.isCrossRepository
    && (flowRunsOf(poll, repo, pr).length > 0 || poll.jobs.some((j) => j.regenerate !== undefined && sameRepo(j.repo, repo) && j.pr === pr.number));
  // A full list may leave out some of the workers' own: besides it, the watcher's (and its configured GitHub App bot's) are read on
  // their own, up to 1000, the highest maxOpenPullRequests (MAX_OPEN in settings-watch.mts), each as the list's object where it has one, so a
  // label this poll changes on it counts.
  const earlyAppBot = namesOf(repo).repository === 'github' ? poll.appBot ?? null : null;
  const appSlug = earlyAppBot?.endsWith('[bot]') ? earlyAppBot.slice(0, -5) : null;
  const ownOpen = () => {
    const by = [
      ...prs,
      ...repositoryOf(repo).pullRequests(repo, { state: 'open', author: '@me', limit: 1000 }),
      ...(appSlug ? repositoryOf(repo).pullRequests(repo, { state: 'open', author: `app/${appSlug}`, limit: 1000 }) : []),
    ];
    const seen = new Set<number>();
    return by.filter((o) => !seen.has(o.number) && (seen.add(o.number), true)).map((o) => prs.find((pr) => pr.number === o.number) ?? o);
  };
  const listedMine = (prs.length < 200 ? prs : ownOpen()).filter(worker);
  // A full list while the App bot login is unread leaves out the App's own: each a regenerate job of jobs.json worked on stays
  // counted, with its labels of the last count where it had one, until the login is read (retireClosed drops the job of a closed one).
  // A flow run's is the watcher's login's own (runs/push.mts pushPullRequest), so ownOpen lists it.
  const last = poll.scoped.get(repo.toLowerCase())?.mine ?? [];
  const kept = prs.length === 200 && namesOf(repo).repository === 'github' && poll.appBot === undefined
    ? [...new Set(poll.jobs.flatMap((j) => (sameRepo(j.repo, repo) && j.regenerate !== undefined && !j.closed && j.pr !== undefined ? [j.pr] : [])))]
      .filter((n) => !listedMine.some((c) => c.number === n)).map((n) => last.find((pr) => pr.number === n) ?? { number: n, labels: [] })
    : [];
  const mine = [...listedMine, ...kept];
  // Its limits stay those of its last config read until the next one.
  const scoped = {
    repo,
    mine,
    heads: prs.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName),
    limits: poll.scoped.get(repo.toLowerCase())?.limits ?? limitsOf(poll.cfg.watch, repo, poll.committed.get(repo.toLowerCase())).repo,
  };
  poll.scoped.set(repo.toLowerCase(), scoped);
  return scoped;
}
// Creates the labels of the watcher in repo, once per watcher run.
export function createLabels(repo: string, names: Labels, poll: Poll) {
  // The labels exist before the watcher first sets them or a session looks for cl:session; --force makes it a no-op for a label that exists.
  if (!poll.labelled.has(repo.toLowerCase())) {
    for (const [role, description] of FORCED) trackerOf(repo).createLabel(repo, { name: names[role], description, color: 'ededed' }, true);
    for (const [role, description] of KEPT) {
      try { trackerOf(repo).createLabel(repo, { name: names[role], description, color: 'ededed' }); } catch (e) {
        if (!/already exists/.test(String((e as { stderr?: string }).stderr ?? ''))) throw e;
      }
    }
    poll.labelled.add(repo.toLowerCase());
  }
}
// The rules of a base branch, and whether they ask for signed commits.
type BranchReads = { rulesOf: (branch: string) => BranchRules; signs: (branch: string) => boolean };
export function branchReads(repo: string, poll: Poll): BranchReads {
  // Each base branch's rules, kept a day (branch-rules.mts) and asked once per poll, only for a decision that needs them; a failed read
  // throws each time it is asked.
  const ruleReads = new Map<string, BranchRules | { failed: unknown }>();
  let actor: string | undefined;
  const rulesOf = (branch: string): BranchRules => {
    if (!ruleReads.has(branch)) {
      try { ruleReads.set(branch, keptBranchRules(repositoryOf(repo), actor ??= repositoryOf(repo).login(), repo, branch)); } catch (e) { ruleReads.set(branch, { failed: e }); }
    }
    const read = ruleReads.get(branch)!;
    if ('failed' in read) throw read.failed;
    return read;
  };
  // Each base branch's signature rule, for a pull request that GitHub blocks or a follow-up.
  const signed = new Map<string, boolean>();
  const signs = (branch: string) => {
    // A rules read that fails (a plan without rulesets, say) counts as no signature rule, so it holds no other decision; so does a
    // rule source the login may not read (classic branch protection without Administration read), which is logged.
    if (!signed.has(branch)) {
      try {
        const rules = rulesOf(branch);
        signed.set(branch, rules.signedCommits);
        if (!rules.signedCommits && rules.unread.length) note(poll, `${repo} ${branch} rules`, `${rules.unread.join(', ')} not read, taken as no signature rule there`, 'warn');
      } catch (e) {
        signed.set(branch, false);
        note(poll, `${repo} ${branch} rules`, `not read, taken as no signature rule: ${message(e)}`, 'warn');
      }
    }
    return signed.get(branch) === true;
  };
  return { rulesOf, signs };
}
