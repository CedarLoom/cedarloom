// Stacked pull requests (docs/watcher/stacks.md, docs/decisions/0023-stack-branches-rebase.md): which ready issue builds on the pull request
// of the issue it follows, how a part is rebased onto the part below it, and which pull requests land as a stack. No model call decides any
// of it: each function reads what it is given, git and the repository provider apart.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hookFreeGit } from '../core/git.mts';
import { checkStates } from '../core/merge.mts';
import { BRANCH } from '../core/policy.mts';
import { REPOSITORY_PROVIDERS, type OpenPullRequest } from '../providers/tracker/contract.mts';

// A stack holds at most this many pull requests; one more waits until the bottom one merges.
export const STACK_CAP = 3;

// Whether the repository stacks: its `stacks` setting is on and its repository provider has stacked pull requests natively (the others
// take sequential pull requests, which is what an issue waiting for its blocker's merge is).
export const stacksOn = (cfg: { stacks: boolean; providers: { repository: string } }) => cfg.stacks && REPOSITORY_PROVIDERS[cfg.providers.repository]?.support.stacks === undefined;

type Part = Pick<OpenPullRequest, 'number' | 'headRefName' | 'headRefOid' | 'baseRefName' | 'isDraft' | 'isCrossRepository' | 'labels' | 'checks'>;

// The open pull requests pr sits on, bottom first: each one's head is the next one's base, down to one on the default branch (def).
// [] for a pull request on def; null where the chain is cut (a base that is no open pull request's head) or loops.
export function below(prs: Part[], pr: Part, def: string): Part[] | null {
  const chain: Part[] = [];
  for (let at = pr; at.baseRefName !== def;) {
    const lower = prs.find((p) => p.headRefName === at.baseRefName && !p.isCrossRepository);
    if (!lower || lower === pr || chain.includes(lower)) return null;
    chain.unshift(lower);
    at = lower;
  }
  return chain;
}

// The pull request number an issue stacks on, or null (it stays parallel). Its one open blocker, with no Starts after line, stacks on the
// pull request that blocker has (closing: the one open pull request of the repository that closes issue n, null for none or several): a
// Blocked by edge, also the chain `issue split --chain` writes between the parts of a split L ticket. With no blocker, the one pull
// request its Starts after line names alone stacks it: an ordered series of issues names its order there. repo: the issue's repository.
export function lowerOf({ repo, blockers, after }: { repo: string; blockers: string[]; after: { times: unknown[]; pulls: string[]; bad: unknown[] } }, closing: (n: number) => number | null): number | null {
  const here = (ref: string) => { const [, name, n] = /^(.+)#(\d+)$/.exec(ref) ?? []; return name?.toLowerCase() === repo.toLowerCase() ? Number(n) : null; };
  const alone = !after.times.length && !after.bad.length;
  if (blockers.length === 1 && alone && !after.pulls.length) { const n = here(blockers[0]!); return n === null ? null : closing(n); }
  if (!blockers.length && alone && after.pulls.length === 1) return here(after.pulls[0]!);
  return null;
}

// Where an issue's pull request goes: on the head branch of pull request lower, as the part above it, or null. The lower one must be
// open, ready (no draft), of this repository, with every check green and no needs-human label, with no pull request on it yet (a stack
// has no branches) and with room: its stack and the new part hold at most STACK_CAP pull requests. def: the default branch; needsHuman: its label.
export function stackOn(prs: Part[], lower: number, { def, needsHuman }: { def: string; needsHuman: string }): { base: string; parent: number } | null {
  const p = prs.find((x) => x.number === lower);
  if (!p || p.isDraft || p.isCrossRepository || p.labels.some((l) => l.name.toLowerCase() === needsHuman.toLowerCase())) return null;
  if (prs.some((x) => x.baseRefName === p.headRefName)) return null;
  const chain = below(prs, p, def);
  if (!chain || chain.length + 2 > STACK_CAP) return null;
  const states = checkStates(p.checks);
  return states.length && states.every((s) => s.state === 'green') ? { base: p.headRefName, parent: p.number } : null;
}

type Git = (...args: string[]) => string;

// Whether commit a is an ancestor of b (exit 1: no; any other failure throws).
export function isAncestor(git: Git, a: string, b: string): boolean {
  try { git('merge-base', '--is-ancestor', a, b); return true; } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
}

// What a part (head) needs to be rebased onto, or null for nothing. lower: the part below it as the provider reads it now (its state, and
// its head: the last one a merged part had); tip: the default branch's tip. An open lower part's tip must be in the part's history. A
// merged one was squashed, so the part still holds its original commits: they leave, the part goes onto the default branch's tip
// (`git rebase --onto <tip> <the merged part's last head>`). A lower part closed unmerged leaves the stack broken: throws.
export function restackOnto(git: Git, head: string, lower: { number: number; state: string; head: string }, tip: string): { onto: string; from?: string } | null {
  if (lower.state === 'OPEN') return isAncestor(git, lower.head, head) ? null : { onto: lower.head };
  if (lower.state === 'MERGED') return isAncestor(git, lower.head, head) ? { onto: tip, from: lower.head } : null;
  throw new Error(`the part below it, #${lower.number}, closed without merging`);
}

// Rebases branch, at head, onto onto (git rebase --onto, from the last commit of the part below it that the branch still carries, else
// `git rebase`, which leaves out a commit onto holds by its patch), in a temporary worktree of the clone, and pushes it with a lease on
// head. sign: every commit it makes is signed (-S). fence runs right before the push and throws to hold it. Returns the pushed commit;
// on a conflict, which the conflict follow-up resolves, the files it left conflicted, with nothing pushed or changed.
export function restack(clone: string, { branch, head, onto, from, sign }: { branch: string; head: string; onto: string; from?: string | undefined; sign: boolean }, fence: () => void, git: Git = hookFreeGit(clone)): string | string[] {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-restack-'));
  try {
    git('worktree', 'add', '--quiet', '--detach', dir, head);
    const own = hookFreeGit(dir);
    try {
      own('rebase', '--quiet', '--no-fork-point', ...(sign ? ['-S'] : []), ...(from !== undefined && isAncestor(own, from, head) ? ['--onto', onto, from] : [onto]));
    } catch (e) {
      const files = own('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
      if (!files.length) throw e;
      own('rebase', '--abort');
      return files;
    }
    const tip = own('rev-parse', '--verify', 'HEAD^{commit}').trim();
    fence();
    // The lease pins the push to the head the decision read: a push since then rejects it.
    own('push', '--quiet', `--force-with-lease=refs/heads/${branch}:${head}`, 'origin', `${tip}:refs/heads/${branch}`);
    return tip;
  } finally {
    try { git('worktree', 'remove', '--force', dir); } catch { /* left to git worktree prune */ }
    rmSync(dir, { recursive: true, force: true });
  }
}

// The restack of pull request pr, when it is a part above another: onto the open part below it that moved, or, once the part it was
// opened on merged (parent: the pull request its flow run stacked it on; read: its state and last head), onto the default branch's tip.
// The line to log where it pushed or left a conflict to the conflict follow-up, null where nothing is due. sign: the commits are signed.
export function restackPart(clone: string, { pr, prs, def, parent, read, sign }: { pr: Part; prs: Part[]; def: string; parent: number | null; read: (n: number) => { state: string; head: string }; sign: boolean }, fence: () => void, git: Git = hookFreeGit(clone)): string | null {
  const chain = below(prs, pr, def);
  const under = chain?.at(-1);
  let lower: { number: number; state: string; head: string };
  if (under) lower = { number: under.number, state: 'OPEN', head: under.headRefOid };
  else if (chain && parent !== null) {
    const was = read(parent);
    if (was.state !== 'MERGED') return null;
    lower = { number: parent, state: 'MERGED', head: was.head };
  } else return null;
  if (!BRANCH.test(def) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  git('fetch', '--quiet', 'origin', `+refs/heads/${def}:refs/remotes/origin/${def}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`, lower.head);
  const tip = git('rev-parse', '--verify', `refs/remotes/origin/${def}^{commit}`).trim();
  const head = git('rev-parse', '--verify', `refs/remotes/origin/${pr.headRefName}^{commit}`).trim();
  if (head !== pr.headRefOid) return `wait: the head moved to ${head.slice(0, 7)}, restacked on the next poll`;
  const onto = restackOnto(git, head, lower, tip);
  if (!onto) return null;
  const done = restack(clone, { branch: pr.headRefName, head, ...onto, sign }, fence, git);
  const where = lower.state === 'OPEN' ? `#${lower.number}` : def;
  return Array.isArray(done) ? `wait: restacking onto ${where} conflicts in ${done.join(', ')}: the conflict follow-up takes it once GitHub reports it` : `restacked onto ${where}, pushed ${done.slice(0, 7)}`;
}
