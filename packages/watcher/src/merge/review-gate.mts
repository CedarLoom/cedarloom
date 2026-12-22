// The review gate of the watcher's own pull requests: verdicts, findings and the round gate.
import { BRANCH } from '@cedarloom/config/policy';
import { freshness, holdsHuman, ownerCleared, ruleHashOf, standing, type Standing } from '@cedarloom/config/verdict';
import { blockedPaths } from '@cedarloom/contracts/owner-paths';
import type { ComparedFile } from '@cedarloom/contracts/tracker';
import { hookFreeGit } from '@cedarloom/shared/git';
import { rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import type { RoundGate } from '@cedarloom/shared/task-record';
import { comment, type Config, log, message, note, type Poll, repositoryOf } from '../common.mts';
import { runsOf } from '../records/flow-runs.mts';
import type { Decision, Pr } from '../records/pull-request.mts';
import { prKeys } from '../records/takes.mts';
import { type Finding, handedOver, publish, recorded } from '../review-record.mts';
import { takeMoved } from '../run-journal.mts';
import { roundGate } from '../tasks.mts';
import { sensitiveFiles } from './hold.mts';
import { baseLinks, baseTipOf, NextPoll } from './land.mts';

// Whether head, origin's branch as fetched now, descends from one of left and changes no sensitive path since it (sensitiveFiles, by the
// links of the default branch's tip base, read only for a change): its sensitive files are then those of that head of left.
export function ownSince(git: ReturnType<typeof hookFreeGit>, repo: string, branch: string, head: string, left: string[], base: string, sensitivePaths: string[]): boolean {
  if (!BRANCH.test(branch)) throw new Error('a branch has no plain name');
  git('fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
  if (git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim() !== head) return false;
  let links: [string, () => string][] | string | undefined;
  return left.some((from) => {
    try { git('merge-base', '--is-ancestor', from, head); } catch { return false; }
    // Without renames a moved file counts by both its paths.
    const files = git('diff', '--no-renames', '--name-only', '-z', from, head, '--').split('\0').filter(Boolean);
    if (!files.length) return true;
    links ??= baseLinks(repo, base);
    return typeof links !== 'string' && sensitiveFiles(files, sensitivePaths, links).length === 0;
  });
}
// Which of files are sensitive on repo (sensitiveFiles), by the links of the base's tip, read at the first call: every one without them.
function sensitiveOn(repo: string, tip: () => string, cfg: Config): (files: string[]) => string[] {
  let links: ReturnType<typeof baseLinks> | undefined;
  return (files) => { links ??= baseLinks(repo, tip()); return typeof links === 'string' ? files : sensitiveFiles(files, [...cfg.sensitivePaths, ...blockedPaths(cfg.ownerPaths)], links); };
}
// Records and posts the findings the newest review follow-up of pr handed over at its end (review-record.mts), once. A result file that
// cannot be read posts nothing: the review counts as one without findings (decide).
export function postFindings(repo: string, pr: Pr, cfg: Config, poll: Poll) {
  const at = `${repo}#${pr.number}`;
  const job = poll.jobs.findLast((j) => sameRepo(j.repo, repo) && j.pr === pr.number && j.review);
  if (!job?.handled || job.stopped || !job.worktree || !job.head) return;
  const review = { job: job.job, repo, pr: pr.number, head: job.head, worktree: job.worktree };
  if (recorded(review)) return;
  let findings: Finding[];
  try { findings = handedOver(review.worktree); } catch (e) { return note(poll, `${at} findings`, `of review follow-up ${job.job} not posted: ${message(e)}`, 'warn'); }
  if (!findings.length || takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) return;
  let summary = cfg.reviewFindings === 'summary';
  if (cfg.reviewFindings === null) try { summary = repositoryOf(repo).isPublic(repo); } catch (e) {
    summary = true;
    note(poll, `${at} findings`, `posted as on a public repository, its visibility was not read: ${message(e)}`, 'warn');
  }
  publish(review, findings, summary, sensitiveOn(repo, () => baseTipOf(repo, pr.baseRefName), cfg), (body) => comment(repo, pr.number, body));
}
// The verdicts the runs of pr recorded, a run without a pull request by its branch.
export const verdictsOf = (poll: Poll, repo: string, pr: Pr) => runsOf(poll).filter((r) => sameRepo(r.repo, repo) && (r.pr === null ? r.branch === pr.headRefName : r.pr === pr.number)).flatMap((r) => r.verdicts);
// The review gate of pr at risk (decide's review), null where required, the class it needs a review at (reviewAfter), is null and no needs-human verdict holds: the standing of its head by
// the verdicts the runs of its pull request recorded (a run without one: of its branch; a needs-human one the owner answered by removing the label counts as a pass, ownerCleared) under the gates of risk or a higher class
// (packages/config/src/verdict.mts), judged in the clone against the tip of its base. A head that moved since the list was read throws, and the pull
// request waits for the next poll. A recheck since a commit that is no ancestor of the head, as after a force push, takes a full review.
// shortcut: the head's merge base comes from the clone, which workers share; take it from the repository provider once one offers it.
export function reviewGate(repo: string, clone: () => string, pr: Pr, cfg: Config, poll: Poll, risk: Risk, required: Risk | null, answered: () => { labelled: string | null; unlabelled: string | null }): { standing: Standing; fixRounds: number } | null {
  const gate = cfg.flow.gates[risk];
  const rules = new Set(RISKS.slice(rankOf(risk, RISKS)).map((r) => ruleHashOf(r, cfg.flow.gates[r])));
  const verdicts = ((v) => (holdsHuman(v) ? ownerCleared(v, answered().labelled, answered().unlabelled) : v))(verdictsOf(poll, repo, pr).filter((v) => rules.has(v.ruleHash)));
  if (!required && !holdsHuman(verdicts)) return null;
  if (!verdicts.length) return { standing: { valid: false, failed: false, recheck: null }, fixRounds: gate.fixRounds };
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone());
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName);
  if (head !== pr.headRefOid) throw new NextPoll(`review gate: the head moved to ${head}, judged on the next poll`);
  const base = tip(pr.baseRefName);
  const at = { headSha: head, baseSha: git('merge-base', head, base).trim() };
  const sensitive = sensitiveOn(repo, () => base, cfg);
  const found = standing(verdicts, { treeSha: git('rev-parse', `${head}^{tree}`).trim(), baseSha: at.baseSha }, required ? gate.review : 0, (v) => freshness(git, v, at, { recheckShare: cfg.flow.recheckShare, sensitive }));
  const ancestor = (commit: string) => { try { git('merge-base', '--is-ancestor', commit, head); return true; } catch { return false; } };
  return { standing: !found.valid && found.recheck && !ancestor(found.recheck.since) ? { ...found, recheck: null } : found, fixRounds: gate.fixRounds };
}
// The round gate's shadow of follow-up f on pr (tasks.mts roundGate): logs whether each of its review bot threads would start or skip it,
// and gives the counts its job records. It runs once the worker runs and its count comment is posted, so its reads change no start; a
// push it cannot read is logged and records none.
export function shadowGate(repo: string, pr: Pr, f: Extract<Decision, { action: 'follow-up' }>): RoundGate | undefined {
  if (!('pushed' in f) || f.pushed === undefined || !f.threads?.length) return undefined;
  try {
    const judged = roundGate(f.threads, comparedSince(repo, f.pushed, pr.headRefOid));
    for (const { thread, start } of judged) log(`${repo}#${pr.number}: round gate shadow, follow-up ${f.n}: ${start ? 'would-start' : 'would-skip'} ${thread.url}`);
    const wouldSkip = judged.filter((j) => !j.start).length;
    return { wouldStart: judged.length - wouldSkip, wouldSkip };
  } catch (e) {
    log(`${repo}#${pr.number}: round gate shadow not read: ${message(e)}`, 'warn');
    return undefined;
  }
}
// The most files GitHub lists for a comparison; a list that long may be cut.
const COMPARE_CAP = 300;
// The files from commit to head of repo, as the repository provider compares them: null where head did not grow from commit (a rebase
// leaves the comparison running from the fork point, with the base's line numbers), and where it lists COMPARE_CAP files or more, which
// may lack a file.
export function comparedSince(repo: string, commit: string, head: string): ComparedFile[] | null {
  if (repositoryOf(repo).compareStatus(repo, commit, head, true) !== 'ahead') return null;
  const files = repositoryOf(repo).comparedFiles(repo, commit, head);
  return files && files.length < COMPARE_CAP ? files : null;
}
