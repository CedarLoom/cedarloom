// Stacked pull requests (docs/watcher/stacks.md, docs/decisions/0023-stack-branches-rebase.md): which ready issue builds on the pull request
// of the issue it follows, and how a part is rebased onto the part below it. No model call decides any of it: each function reads what it
// is given, git and the repository provider apart.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hookFreeGit } from '@cedarloom/shared/git';
import { checkStates } from '@cedarloom/config/merge';
import { BRANCH } from '@cedarloom/config/policy';
import { uncut } from './common.mts';
import type { Holding } from './ready.mts';
import { withoutBots } from './watch.mts';
import { REPOSITORY_PROVIDERS, type OpenPullRequest } from '@cedarloom/contracts/tracker';

// A stack holds at most this many pull requests; one more waits until the bottom one merges.
const STACK_CAP = 3;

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
// request its Starts after line names alone stacks it: an ordered series of issues names its order there. repo: the issue's repository. A dropped
// blocker (ready.mts Holding) stacks nothing, even while its pull request is still open.
export function lowerOf({ repo, blockers, after }: { repo: string; blockers: Holding[]; after: { times: unknown[]; pulls: string[]; tickets: unknown[]; bad: unknown[] } }, closing: (n: number) => number | null): number | null {
  const here = (ref: string) => { const [, name, n] = /^(.+)#(\d+)$/.exec(ref) ?? []; return name?.toLowerCase() === repo.toLowerCase() ? Number(n) : null; };
  const alone = !after.times.length && !after.tickets.length && !after.bad.length;
  if (blockers.length === 1 && blockers[0]!.dropped === null && alone && !after.pulls.length) { const n = here(blockers[0]!.ref); return n === null ? null : closing(n); }
  if (!blockers.length && alone && after.pulls.length === 1) return here(after.pulls[0]!);
  return null;
}

// Where an issue's pull request goes: on the head branch of pull request lower, as the part above it, or null. The lower one must be
// open, ready (no draft), of this repository, one of the watcher's own (owned), with every check green (a review bot's, in bots, never
// counts) and no needs-human label, with no pull request on it yet and no run on it (occupied: the pull requests that open runs stack on),
// and with room: its stack and the new part hold at most STACK_CAP pull requests. def: the default branch; needsHuman: its label.
export function stackOn(prs: Part[], lower: number, { def, needsHuman, owned, occupied, bots }: { def: string; needsHuman: string; owned: (n: number) => boolean; occupied: ReadonlySet<number>; bots: string[] }): { base: string; parent: number } | null {
  const p = prs.find((x) => x.number === lower);
  if (!p || p.isDraft || p.isCrossRepository || !owned(lower) || occupied.has(lower) || p.labels.some((l) => l.name.toLowerCase() === needsHuman.toLowerCase())) return null;
  if (prs.some((x) => x.baseRefName === p.headRefName)) return null;
  const chain = below(prs, p, def);
  if (!chain || chain.length + 2 > STACK_CAP) return null;
  const states = checkStates(withoutBots(p.checks, () => bots, () => p.checks).checks);
  return states.length && states.every((s) => s.state === 'green') ? { base: p.headRefName, parent: p.number } : null;
}

type Git = (...args: string[]) => string;
const COMMIT = /^[0-9a-f]{40,64}$/;

// Whether commit a is an ancestor of b (exit 1: no; any other failure throws).
function isAncestor(git: Git, a: string, b: string): boolean {
  try { git('merge-base', '--is-ancestor', a, b); return true; } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
}

// Whether commit a is an ancestor of b; false for a commit this clone does not hold (an old head of a part, rewritten since).
const isKnownAncestor = (git: Git, a: string, b: string) => { try { return isAncestor(git, a, b); } catch (e) { if ((e as { status?: number }).status === 128) return false; throw e; } };

// What a part (head) needs to be rebased onto, or null for nothing. lower: the part below it as the provider reads it now (its state, and
// its head: the last one a merged part had); tip: the default branch's tip; seen: the heads the part below it had before, newest first,
// since the part below is rebased itself when the one under it merges. An open lower part's tip must be in the part's history, else the
// part goes onto it, leaving the commits of the lower head it was built on (`git rebase --onto <lower tip> <that head>`: the newest of seen
// the part holds). A merged lower part was squashed, so the part still holds its original commits: they leave, the part goes onto the
// default branch's tip the same way. A part that holds a merge of its own, as a conflict follow-up makes, is never rebased, which would drop
// how that merge was resolved: it follows its base by merges from then on. A lower part closed unmerged leaves the stack broken: throws.
export function restackOnto(git: Git, head: string, lower: { number: number; state: string; head: string }, tip: string, seen: string[]): { onto: string; from?: string } | null {
  const from = [lower.head, ...seen].find((h) => isKnownAncestor(git, h, head));
  const merged = () => git('rev-list', '--merges', '-n', '1', `${from ?? lower.head}..${head}`).trim() !== '';
  if (lower.state === 'OPEN') return isAncestor(git, lower.head, head) || merged() ? null : { onto: lower.head, ...(from === undefined ? {} : { from }) };
  // A merge commit or a fast-forward left the part's lower commits on the default branch: nothing to take out.
  if (lower.state === 'MERGED') return !isAncestor(git, lower.head, tip) && from !== undefined && !merged() ? { onto: tip, from } : null;
  throw new Error(`the part below it, #${lower.number}, closed without merging`);
}

// Rebases branch, at head, onto onto (git rebase --onto, from the last commit of the part below it that the branch still carries, else
// `git rebase`, which leaves out a commit onto holds by its patch), in a temporary worktree of the clone, and pushes it with a lease on
// head. sign: every commit it makes is signed (-S). fence runs right before the push and throws to hold it. Returns the pushed commit;
// on a conflict, which the conflict follow-up resolves, the files it left conflicted, with nothing pushed or changed.
export function restack(clone: string, { branch, head, onto, from, sign }: { branch: string; head: string; onto: string; from?: string | undefined; sign: boolean }, fence: () => void, git: Git = hookFreeGit(clone)): string | string[] {
  if (!BRANCH.test(branch) || ![head, onto, from ?? head].every((c) => COMMIT.test(c))) throw new Error('a branch has no plain name, or a commit no full id');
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
    uncut();
    // The lease pins the push to the head the decision read: a push since then rejects it.
    own('push', '--quiet', `--force-with-lease=refs/heads/${branch}:${head}`, 'origin', `${tip}:refs/heads/${branch}`);
    return tip;
  } finally {
    try { git('worktree', 'remove', '--force', dir); } catch { /* left to git worktree prune */ }
    rmSync(dir, { recursive: true, force: true });
  }
}

type Restack = { branch: string; head: string; def: string; lower: { number: number; state: string; head: string }; seen: string[] };
// What branch, at head, needs to be rebased onto (restackOnto) to be up to date with the part below it (lower: that pull request as the
// provider reads it now, its last head if it merged) or, merged, the default branch (def), with both fetched; null where nothing is due. A
// lower part closed unmerged throws.
export function restackDue(clone: string, { branch, head, def, lower, seen }: Restack, git: Git = hookFreeGit(clone)): ReturnType<typeof restackOnto> {
  if (!BRANCH.test(def) || !BRANCH.test(branch) || ![head, lower.head, ...seen].every((c) => COMMIT.test(c))) throw new Error('a branch has no plain name, or a commit no full id');
  // By its commit: the host keeps a merged part's last head after its branch is deleted, under a ref each provider names its own way.
  git('fetch', '--quiet', 'origin', `+refs/heads/${def}:refs/remotes/origin/${def}`, `+refs/heads/${branch}:refs/remotes/origin/${branch}`, lower.head);
  const tip = git('rev-parse', '--verify', `refs/remotes/origin/${def}^{commit}`).trim();
  if (git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim() !== head) throw new Error(`branch ${branch} is not at ${head}`);
  return restackOnto(git, head, lower, tip, seen);
}
// Brings branch up to date so: restack, once restackDue finds something to do. Null where nothing is due; the pushed commit; the conflicted
// files where the rebase conflicts, which changes and pushes nothing. sign: read only once a rebase is due.
export function restackTo(clone: string, at: Restack & { sign: () => boolean }, fence: () => void, git: Git = hookFreeGit(clone)): string | string[] | null {
  const onto = restackDue(clone, at, git);
  return onto ? restack(clone, { branch: at.branch, head: at.head, ...onto, sign: at.sign() }, fence, git) : null;
}
