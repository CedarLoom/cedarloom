// One repository as a poll reads it: its open pull requests, its use of its limits, its labels and the rules of its branches.
import { type LabelRole, type Labels, mergesItself } from '@cedarloom/config/config';
import type { BranchRules } from '@cedarloom/contracts/tracker';
import { type BranchRuleName, inForce, type OwnBranchRules, type RuleSet, withLearned } from '@cedarloom/contracts/tracker-rules';
import { limitsOf, type Mode } from '@cedarloom/shared/order';
import type { writers } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { fits } from '../branch-check.mts';
import { keptBranchRules, learnBranchRules, learnedBranchRules, loginAt } from '../branch-rules.mts';
import { message, namesOf, note, type Poll, type Queued, type repoConfig, repositoryOf } from '../common.mts';
import { requiresCheck } from '../host-rules.mts';
import { flowRunsOf } from '../records/flow-runs.mts';
import type { QueueState } from '../merge/merge-queue.mts';
import type { QueueFault } from '../merge/queue-fault.mts';
import type { Pr } from '../records/pull-request.mts';
import { ALERT_POLL } from '../select/alert-runs.mts';
import type { RedBranch } from './default-branch.mts';
import type { SessionReads } from './sessions.mts';

// The labels each repository the watcher polls has, by role, with their descriptions.
export const LABELS: [LabelRole, string][] = [['session', 'A session works on this pull request'], ['needsHuman', 'Waits for the owner'], ['fromBacklog', "A backlog run's plan: nothing changed. The owner accepts its items or closes it."], ['fromMaintain', "A maintain run's plan: nothing changed. The owner accepts its items or closes it."], ['planAccepted', "The owner accepts a plan issue's items, or a ticket's text before its build."], ['plan', 'CedarLoom may read and plan the issue and ask on it; it does not start work.'], ['uncapped', 'Lifts the usage caps of this task when a writer adds it'], ['hooksOk', 'Workers may start with the hook files the branch changed, as they are when a writer adds it']];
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
  mode: Mode;
  // mode is watch: nothing starts or merges here.
  isOff: boolean;
  // Whether whoseWork has this watcher do the work for the whole repository; why none of it starts, as the fix of its red default branch,
  // else null; and whether whoseWork leaves a pull request alone, as one of neither the watcher's login nor its App.
  shared: boolean;
  wholeHeld: string | null;
  theirs: (pr: Pr) => boolean;
} & RedBranch & BranchReads & SessionReads & {
  // Whether a merge of this repository ran this poll, which moved the base; mergedNumbers leaves merged pull requests out of pulls.json.
  merged: boolean;
  // Whether a head of this repository got the base merged in this poll (merge/merge-pull.mts updateHead).
  updated: boolean;
  mergedNumbers: Set<number>;
  // The faults of its merge queue (merge/queue-fault.mts), the open pull requests that fix one, and each pull request's standing to the queue, read
  // once a poll.
  faults: QueueFault[];
  queueFixes: Set<number>;
  queueStates: Map<number, QueueState>;
};
// What is due of repo, with prs open pull requests: its alerts, every 10 minutes, its ready issues (`poll`, and a merged or closed pull request, reads
// these alone at once; the next read is 10 minutes after it), and its issues in the owner's queue. A repository with none of these, no open pull request and a default branch
// not red at its last read needs no config this poll: nothing reads it.
export function dueOf(repo: string, poll: Poll, prs: number) {
  const at = repo.toLowerCase();
  const alertsDue = Date.now() - (poll.alerted.get(at) ?? 0) >= ALERT_POLL;
  const issuesDue = poll.asked || Date.now() - (poll.issuesRead.get(at) ?? 0) >= ALERT_POLL;
  const queued = poll.queued.get(at) ?? [];
  return { alertsDue, issuesDue, queued, configRead: prs > 0 || alertsDue || issuesDue || poll.red.has(at) || queued.length > 0 };
}
// The most open pull requests read of a repository, the newest.
export const MOST = 200;
// Whether repo has more open pull requests than prs, by this poll's count of them; a full list without a count may lack some.
export const listCut = (repo: string, prs: Pr[], poll: Poll) => prs.length === MOST && poll.open?.get(repo.toLowerCase()) !== MOST;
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
  if (listCut(repo, prs, poll)) note(poll, `${repo} pull requests`, 'only the newest 200 open pull requests are watched', 'warn');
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
    limits: poll.scoped.get(repo.toLowerCase())?.limits ?? limitsOf(poll.cfg, repo, poll.cfg.maxOpenPullRequests).repo,
  };
  poll.scoped.set(repo.toLowerCase(), scoped);
  return scoped;
}
// The host's rules of a base branch, read again with recent where the kept ones are over an hour old; the setting's beside them, with those a refused merge named; whether both ask for signed commits; tellRules, which notes for the owner what the default branch's rules lack or do not say;
// learn, which keeps the rules of a refusal and names those not known before; and the message for the watcher's merge of the base into a
// pull request where the usual one breaks a rule on messages.
type BranchReads = { mergeMessage: (pr: Pick<Pr, 'baseRefName' | 'headRefName' | 'title'>) => string | undefined; fixMessage: (pr: Pick<Pr, 'baseRefName' | 'title'>) => string | undefined; rulesOf: (branch: string, recent?: boolean) => BranchRules; ownOf: (branch: string) => OwnBranchRules; signs: (branch: string) => boolean; tellRules: () => void; learn: (branch: string, refused: RuleSet) => BranchRuleName[] };
export function branchReads(repo: string, poll: Poll, { cfg, base }: { cfg: Pick<RepoRead['cfg'], 'branchRules' | 'answers'>; base: string }): BranchReads {
  // Each base branch's rules, kept a day (branch-rules.mts) and asked once per poll, only for a decision that needs them; a failed read
  // throws each time it is asked.
  const ruleReads = new Map<string, BranchRules | { failed: unknown }>();
  let actor: string | undefined;
  const login = () => (actor ??= loginAt(repo, poll));
  const ownOf = (branch: string) => withLearned(cfg.branchRules, learnedBranchRules(repositoryOf(repo), login(), repo, branch));
  // A rule the setting turns off is not checked, so a refusal for it is the owner's.
  const learn = (branch: string, refused: RuleSet) => learnBranchRules(repositoryOf(repo), login(), repo, branch, Object.fromEntries(Object.entries(refused).filter(([name]) => !cfg.branchRules.off.includes(name as BranchRuleName))));
  const recentReads: typeof ruleReads = new Map();
  const rulesOf = (branch: string, recent = false): BranchRules => {
    const reads = recent ? recentReads : ruleReads;
    if (!reads.has(branch)) {
      try {
        const rules = keptBranchRules(repositoryOf(repo), login(), repo, branch, undefined, undefined, recent ? 3_600_000 : undefined);
        for (const each of new Set([reads, ruleReads])) each.set(branch, rules);
      } catch (e) { reads.set(branch, { failed: e }); }
    }
    const read = reads.get(branch)!;
    if ('failed' in read) throw read.failed;
    return read;
  };
  // Notes for cedarloom todo what a branch's rules do not say, or that the default branch requires no check while the watcher merges there by itself.
  const told = (branch: string) => {
    const at = `${repo} ${branch} rules`, provider = repositoryOf(repo), page = provider.webUrl(repo, { kind: 'rules' });
    const lines: string[] = [];
    try {
      const rules = rulesOf(branch), checked = !mergesItself(cfg.answers) || branch !== base || !!ownOf(branch).add.requiredChecks?.length || requiresCheck(namesOf(repo).repository, rules, () => provider.repositorySettings(repo));
      if (rules.unread.length) lines.push(`not all read, and what is not read counts as no rule: ${rules.unread.join(', ')}. See them at ${page}`);
      if (checked === null) lines.push(`not read whether a merge needs a check. See ${provider.webUrl(repo, { kind: 'settings' })}`);
      if (checked === false) lines.push(`no check is required while the watcher merges by itself, so a pull request without checks merges. Require one at ${page}`);
    } catch (e) { lines.push(`not read, so they count as none: ${message(e)}. See them at ${page}`); }
    if (lines.length) note(poll, at, lines.join('. '), 'warn', 'owner');
    else if (poll.seen.has(at)) note(poll, at, 'read');
  };
  // With the alerts' read, every 10 minutes: while the watcher merges by itself, or to end an earlier note.
  const tellRules = () => { if (mergesItself(cfg.answers) || poll.seen.has(`${repo} ${base} rules`)) told(base); };
  // Each base branch's signature rule, for a pull request that GitHub blocks or a follow-up.
  const signed = new Map<string, boolean>();
  const signs = (branch: string) => {
    // A rules read that fails (a plan without rulesets, say) counts as no signature rule, so it holds no other decision; so does a
    // rule source the login may not read (classic branch protection without Administration read). told leaves both to the owner.
    if (!signed.has(branch)) {
      told(branch);
      try { signed.set(branch, inForce(rulesOf(branch), ownOf(branch)).signedCommits); } catch { signed.set(branch, false); }
    }
    return signed.get(branch) === true;
  };
  const mergeMessage = ({ baseRefName, headRefName, title }: Pick<Pr, 'baseRefName' | 'headRefName' | 'title'>) => {
    let patterns: BranchRules['commitPattern'];
    // Without the rules the usual message stands: the check of the new head names it once they are read.
    try { patterns = inForce(rulesOf(baseRefName), ownOf(baseRefName)).commitPattern; } catch { return undefined; }
    // A title with a backtick would end the code span it stands in in a worker's brief.
    // shortcut: where neither text fits, the usual message stands and the next poll starts its rewrite; ask for a message in the setting once a project needs one.
    return fits(patterns, `Merge branch '${baseRefName}' into ${headRefName}`) ? undefined : [`chore: merge ${baseRefName}`, title].find((text) => !text.includes('`') && fits(patterns, text));
  };
  // The message of the commit of what the red CI command changed; undefined where the rules take neither text.
  const fixMessage = ({ baseRefName, title }: Pick<Pr, 'baseRefName' | 'title'>) => {
    const texts = ['chore: apply the red CI command', title];
    try {
      const patterns = inForce(rulesOf(baseRefName), ownOf(baseRefName)).commitPattern;
      return texts.find((text) => fits(patterns, text));
    } catch { return texts[0]; }
  };
  return { rulesOf, ownOf, signs, tellRules, learn, mergeMessage, fixMessage };
}
