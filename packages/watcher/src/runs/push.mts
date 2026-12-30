// The push of a flow run's branch, its pull request's text, and the branch a step's worker hands back.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { approvingApp } from '@cedarloom/config/config';
import { CHECK_DEFINITION_NAMES, CHECK_DEFINITIONS } from '@cedarloom/config/policy';
import { REVIEW_ANSWER, VERDICTS } from '@cedarloom/config/verdict';
import { appendEvent, readArtifact, recordArtifact, type RunState } from '@cedarloom/flow/journal';
import { workerTools } from '@cedarloom/providers/session/registry';
import { escaped } from '@cedarloom/shared/child';
import { hookFreeGit } from '@cedarloom/shared/git';
import { authorLogin } from '@cedarloom/shared/precheck';
import { redactShapes } from '@cedarloom/shared/redact';
import { AGENT_LINE, agentPost } from '@cedarloom/shared/thread';
import { type Job, loader, log, message, repoConfig, repositoryOf, uncut } from '../common.mts';
import { ownerOnly, unsafe } from '../merge-checks.mts';
import { learnPush } from '../push-refusal.mts';
import { isOwnAuthor } from '../records/pull-request.mts';
import { acceptedVerdicts, ownChanges } from './changes.mts';
import { ensureDecisionRecord } from './decisions.mts';
import { closingOf, flowWorktree, issuesOf, lastPush, ownFrom, read, runSandbox, runStart, Unread } from './facts.mts';
import { type Pictures, takesPictures, uploadPictures, without } from './pictures.mts';
import type { AgentStep } from './places.mts';
const { pullRequestFields: PR_FIELDS, flowDraft: FLOW_DRAFT } = workerTools;

// The kind of the title and body the watcher fills from the fields a build or fix step's worker writes (PR_FIELDS, pullRequestText),
// which the run's pull request opens with or takes at its next push.
export const PR_TEXT = 'pull-request';
// The kind of the record that the run's pull request carries a PR_TEXT: it holds that artifact's ID, then the surfaceOf it carries.
const PR_POSTED = 'pull-request-posted';
// The kind of the record that the upload of a PR_TEXT's pictures began, which holds that artifact's ID.
const PR_UPLOADING = 'pull-request-uploading';

// Puts the worktree's head on the run's pull request, recorded as pr.pushed: pushes it to the run's branch with a lease on the head the
// run last pushed there, else on the head it continued (runStart) or none, then opens the pull request, as the GitHub App where the watcher approves under the owner's login (approvingApp), where the run has none, or takes
// the one it opened before its record: with the title and body its build step's worker gave (pullRequestText), else titled as the head's
// commit, and with a run's issue's closing line where the body lacks it (postText). The run's pull request takes a text it does not carry
// yet as its body, also where the head did not move. The push carries the watcher's own credential, which may change what a worker's token cannot, as
// workflows: a change that defines the checks, or a path no command can quote, fails the step, as mergeHold gives such a change to the
// owner. So does a worktree at the commit the run's work starts after (ownFrom), a branch that holds a head the run did not push, an open pull request of
// the branch that the watcher did not open into the run's base branch or the one it opens into now (opensInto), or a run without a branch
// to open into; a failed read, push or open throws Unread. Under a sandbox the push
// goes over HTTPS alone, as a script's git does (runScript).
export function pushPullRequest(runId: string, state: RunState) {
  const repo = state.repo ?? '', branch = state.branch ?? '', { baseBranch } = runStart(state);
  if (!repo || !branch || baseBranch === null) throw new Error('the run recorded no repository, branch or base branch');
  const tree = flowWorktree(runId), git = runGit(state, tree);
  const head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  const pushed = lastPush(runId)?.headSha ?? null;
  const provider = repositoryOf(repo);
  if (pushed === head) {
    if (state.pr !== null) postText(runId, state, state.pr);
    return;
  }
  if (head === ownFrom(state)) throw new Error(`${head === runStart(state).base ? `the run's branch holds no commit ahead of ${baseBranch}` : 'the run made no commit since it started'}, so it has no pull request`);
  const into = state.pr === null ? opensInto(state, baseBranch) : baseBranch;
  ensureDecisionRecord(runId, state, tree, 'pr');
  const nextHead = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  pushBranch(state, tree, nextHead);
  // A pull request of a stacked run joins the stack of the one below it, again on each push (the call keeps one that holds it), while it
  // goes into that one's branch. A link that fails changes nothing else: the part still lands after the one below it, by the poll's own gates.
  const below = runStart(state).stack;
  const link = (n: number) => { if (below !== null) try { if (provider.pullRequest(repo, n).baseRefName === baseBranch) provider.stackPullRequest(repo, below, n); } catch (e) { log(`${repo}#${n} not stacked on #${below}: ${message(e)}`, 'warn'); } };
  let pr = state.pr;
  if (pr === null) {
    const open = read(`the pull requests of ${branch}`, () => provider.pullRequests(repo, { state: 'open', head: branch })).filter((p) => p.headRefName === branch && !p.isCrossRepository);
    const login = read('the login', () => provider.login());
    for (const p of open) {
      const found = read(`pull request #${p.number}`, () => provider.pullRequest(repo, p.number));
      if ((found.author?.login !== login && !openedByApp(repo, found.author?.login)) || ![baseBranch, into].includes(found.baseRefName)) throw new Error(`pull request #${p.number} of ${branch} is not one the watcher opened into ${into}`);
    }
    pr = open[0]?.number ?? null;
    if (pr === null) {
      // A host uploads a picture to a pull request it has, so the one opened here takes its pictures right after (postText).
      const { title, body, text, pictures } = textOf(runId, state, nextHead);
      try {
        const app = approvingApp(loader(repo));
        const url = (app ? workerTools.asApp(app, repo) : provider).createPullRequest(repo, branch, into, title, pictures ? without(body, () => 'its upload follows') : body).trim();
        const made = provider.parseWebUrl(url);
        if (made?.kind !== 'pullRequest') throw new Error(`its link names none: ${url}`);
        pr = made.number;
      } catch (e) { throw new Unread(`pull request of ${branch} not opened: ${message(e)}`); }
      if (into === baseBranch) link(pr);
      if (text && !pictures) posted(runId, text, PR_POSTED, surfaceOf(state));
      appendEvent(runId, { event: 'pr.pushed', pr, headSha: nextHead });
      if (pictures) postText(runId, state, pr);
      return;
    }
  }
  // Recorded before the text: a run cancelled while the text fails still holds the head it pushed. The next push of this head posts the text.
  appendEvent(runId, { event: 'pr.pushed', pr, headSha: nextHead });
  link(pr);
  postText(runId, state, pr);
}
// Whether login is the bot of the App that opens the runs' pull requests of repo (approvingApp), as GitHub takes no approval of one from
// the login that opened it.
export function openedByApp(repo: string, login: string | null | undefined): boolean {
  if (!authorLogin(login).endsWith('[bot]')) return false;
  const app = approvingApp(loader(repo));
  return app !== null && isOwnAuthor(login, '', read('the GitHub App bot login', () => workerTools.appBotLogin(app)));
}
// The branch the run's pull request opens into: its base branch, or for a stacked run whose pull request below merged, whose branch the
// host may have deleted, the default branch it merged into, the one the run's gates take it on (checks-gate.mts pullOf). One that merged
// into another branch, or closed unmerged with its branch gone, leaves none: throws.
function opensInto(state: RunState, baseBranch: string): string {
  const { stack } = runStart(state), repo = state.repo ?? '', provider = repositoryOf(repo);
  if (stack === null) return baseBranch;
  const below = read(`pull request #${stack}`, () => provider.pullRequest(repo, stack));
  const again = 'then start the task again';
  if (below.state === 'MERGED') {
    const landing = read('the default branch', () => repoConfig(repo))?.base ?? null;
    if (below.baseRefName === landing) return landing;
    throw new Error(`the pull request below it, #${stack}, merged into ${below.baseRefName}, not the default branch, so the run opens no pull request: bring #${stack} to the default branch, ${again}`);
  }
  if (below.state === 'CLOSED' && read(`branch ${baseBranch}`, () => provider.branchHead(repo, baseBranch)) === null) throw new Error(`the pull request below it, #${stack}, closed without merging and its branch ${baseBranch} is gone, so the run has no branch to open its pull request into: restore ${baseBranch} and reopen #${stack}, or take #${stack} out of what the task waits for, ${again}`);
  return baseBranch;
}
// Pushes head, in tree, to the run's branch on remote, with a lease on the head the run last pushed there, else on the head it continued or none.
export function pushBranch(state: RunState, tree: string, head: string, remote = 'origin') {
  pushable(tree, state, head);
  const repo = state.repo ?? '', branch = state.branch ?? '', { continued, baseBranch } = runStart(state);
  const at = read(`branch ${branch}`, () => repositoryOf(repo).branchHead(repo, branch));
  if (at === head) return;
  const leased = lastPush(state.runId)?.headSha ?? continued;
  if (at !== leased) throw new Error(`branch ${branch} holds ${at ?? 'nothing'}, which the run did not push${continued === null ? '' : ` or continue`}`);
  uncut();
  try { runGit(state, tree)('push', '--quiet', `--force-with-lease=refs/heads/${branch}:${leased ?? ''}`, remote, `${head}:refs/heads/${branch}`); } catch (e) {
    // The run's next worker is told of a rule the refusal names; a host that cannot be read for it changes nothing of the failure.
    try { if (baseBranch !== null) learnPush(repo, branch, baseBranch, String((e as { stderr?: unknown }).stderr ?? '')); } catch { /* not learned */ }
    throw new Unread(`${head} not pushed to ${branch}: ${message(e)}`);
  }
}
// Puts what a failed run without a pull request committed on its branch, which its retry continues; nothing where it committed nothing.
export function pushForRetry(state: RunState) {
  const tree = flowWorktree(state.runId), head = runGit(state, tree)('rev-parse', '--verify', 'HEAD^{commit}').trim();
  if (head !== ownFrom(state)) pushBranch(state, tree, head);
}
// The watcher's git in tree, a worktree of state's run, which pushes over HTTPS alone under a sandbox, where the run's workers set its
// remotes.
export const runGit = (state: RunState, tree: string) => hookFreeGit(tree, undefined, undefined, runSandbox(state) !== 'none' ? { GIT_ALLOW_PROTOCOL: 'https' } : {});

// How the reason of a push that pushable refused ends, which the comment on the run's issue explains (end.mts keptAt).
export const NOT_PUSHED = 'the watcher pushes no such change';
// Throws where head, in tree, changes what defines the checks or a path no command can quote against the run's base branch as head holds it
// (ownChanges): the watcher pushes no such change.
function pushable(tree: string, state: RunState, head: string) {
  const { files, links } = ownChanges(tree, state, head);
  if (state.batch !== null && files.length > state.batch.hardFiles) throw new Error(`the batch run changed ${files.length} files, more than flow.batch.hardFiles ${state.batch.hardFiles}, so it opens no pull request`);
  const held = [...ownerOnly({ merge: { ownerOnlyPaths: CHECK_DEFINITIONS, ownerOnlyNames: CHECK_DEFINITION_NAMES } }, files, links), ...unsafe(files)];
  if (held.length) throw new Error(`the run changed ${held.map((f) => escaped(f)).join(', ')}, which define the checks or no command can quote, and ${NOT_PUSHED}`);
}

// The origin branch a step whose session provider takes no worktree of its caller's (no worktree capability) works on: the run's own,
// never its pull request's, which only pushPullRequest moves.
export const handOffBranch = (runId: string) => `cedarloom/hand-off/${runId}`;
type HandOff = { branch: string; head: string };

// A path as a case-insensitive file system may name it: compatibility-composed (NFKC: a ligature as its letters), without the code points
// HFS+ ignores, case-folded through upper case (ſ as s).
const folded = (path: string) => path.normalize('NFKC').replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, '').toUpperCase().toLowerCase();
const WORKER_FILES = new Set([VERDICTS, REVIEW_ANSWER, PR_FIELDS, FLOW_DRAFT].map(folded));
// Throws where commit tracks a file a step's worker writes for the watcher to read (its verdicts, review answer or pull request fields), by any name a
// case-insensitive checkout may give that file: a folded name that is one of them, or any name past ASCII in the folder that holds them,
// whose folding no table here can match to the file system's. A hand-off worker's copy would start with its lines, which the watcher
// would take as the worker's own.
function tracksNoWorkerFile(git: (...args: string[]) => string, commit: string) {
  const list = (...paths: string[]) => git('--literal-pathspecs', 'ls-tree', '-z', '--name-only', ...(paths.length ? ['-r'] : []), commit, ...(paths.length ? ['--', ...paths] : [])).split('\0').filter(Boolean);
  const top = folded(VERDICTS.split('/')[0]!), dirs = list().filter((name) => folded(name) === top);
  const tracked = dirs.length ? list(...dirs).filter((path) => WORKER_FILES.has(folded(path)) || /[^\x20-\x7e]/.test(path)) : [];
  if (tracked.length) throw new Error(`${commit} tracks ${tracked.join(', ')}, which a step's worker writes for the watcher alone`);
}

// Hands the run's head to such a step: pushes the run worktree's head to its hand-off branch, which the watcher alone writes before the
// step's worker starts, as pushPullRequest would push it (pushable), and as no head that tracks a worker's file (tracksNoWorkerFile);
// gives the branch and that head.
export function handOff(state: RunState): HandOff {
  const tree = flowWorktree(state.runId), git = runGit(state, tree), branch = handOffBranch(state.runId);
  const head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  pushable(tree, state, head);
  tracksNoWorkerFile(git, head);
  uncut();
  git('push', '--quiet', '--force', 'origin', `${head}:refs/heads/${branch}`);
  return { branch, head };
}

// Takes a hand-off step's work into the run's worktree: the head its worker pushed to the hand-off branch, which must be the handed head
// for a step that commits nothing (read-only, or a pick) and else descend from it, as the worktree's own head still is that head or, taken
// already by an end not recorded, the pushed one, and which tracks no worker's file (tracksNoWorkerFile). The worktree then moves there,
// a fast-forward.
export function landHandOff(state: RunState, { step, tree }: AgentStep, { branch, head }: HandOff) {
  const git = runGit(state, tree), got = fetched(state, tree, branch);
  const at = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  if (at !== head && at !== got) throw new Error(`the run's worktree is at ${at}, not at ${head}, the head the step was handed`);
  const commits = step.writeAccess === 'workspace' && !(step.kind === 'merge' && step.strategy === 'pick');
  if (!commits && got !== head) throw new Error(`its worker moved ${branch} to ${got}, which its step does not let it commit`);
  try { git('merge-base', '--is-ancestor', head, got); } catch { throw new Error(`${branch} holds ${got}, which does not descend from ${head}, the head the step was handed`); }
  tracksNoWorkerFile(git, got);
  git('merge', '--quiet', '--ff-only', got);
  const now = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  if (now !== got) throw new Error(`the run's worktree is at ${now}, not at ${got}`);
}

// The commit origin's branch holds, fetched into tree, a worktree of state's run.
export function fetched(state: RunState, tree: string, branch: string): string {
  const git = runGit(state, tree);
  git('fetch', '--quiet', '--no-tags', 'origin', `refs/heads/${branch}`);
  return git('rev-parse', '--verify', 'FETCH_HEAD^{commit}').trim();
}

// The worktree a hand-off step's worker ran in, as its provider named it, where its files are read; null where it named none.
export const handedFiles = (job: Pick<Job, 'worktree'>) => (typeof job.worktree === 'string' && isAbsolute(job.worktree) ? job.worktree : null);

// The ref of the run's worktree that holds the commits of its hand-off branch no step landed, which the run's end keeps (keepCommits).
export const UNLANDED = 'refs/worktree/cedarloom-hand-off';
// Fetches the hand-off branch of state's run there where it holds commits the head of tree, the run's worktree, lacks. Gives whether
// origin has the branch.
export function holdHandOff(state: RunState, tree: string): boolean {
  const git = runGit(state, tree), branch = handOffBranch(state.runId);
  if (!git('ls-remote', 'origin', `refs/heads/${branch}`).trim()) return false;
  const got = fetched(state, tree, branch);
  try { git('merge-base', '--is-ancestor', got, 'HEAD'); } catch { git('update-ref', UNLANDED, got); }
  return true;
}

// Deletes the run's hand-off branch on origin where it is there, from the run's worktree while the run is open, which holds what no step
// landed of it first (holdHandOff), else from the run's clone, to the origin the run recorded at its start where it did, as the run's end
// keeps that and removes its worktree, maybe partly: when the provider cleaned up a hand-off step's worker, whose processes then push no
// more (retireFlowJobs), when a start that pushed it failed, and when the run ends. Gives whether the branch is gone; a failed delete is logged.
export function dropHandOff(state: RunState, branch: string): boolean {
  try {
    const tree = flowWorktree(state.runId), { clone, origin } = runStart(state), open = state.status !== 'ended';
    if (!open && clone === null) throw new Error("the run ended and its start names no clone");
    const git = open ? runGit(state, tree) : hookFreeGit(clone!, undefined, undefined, runSandbox(state) !== 'none' ? { GIT_ALLOW_PROTOCOL: 'https' } : {});
    const remote = open ? 'origin' : origin ?? 'origin';
    if (open ? holdHandOff(state, tree) : git('ls-remote', remote, `refs/heads/${branch}`).trim()) git('push', '--quiet', remote, `:refs/heads/${branch}`);
    return true;
  } catch (e) {
    log(`${state.repo} flow run ${state.runId}: hand-off branch ${branch} not deleted: ${message(e)}`, 'warn');
    return false;
  }
}

// The section of the pull request that says what new public surface each reviewer's latest verdict declared, '' where none declared, as in a
// repository without reviewSpecs. Cut so that a body of BODY_MAX (step-ends.mts) with it stays below GitHub's 65,536 characters.
const MAX_SURFACE_TEXT = 4000;
function surfaceOf(state: RunState): string {
  const code = (text: string) => `\`${text.replaceAll('`', "'")}\``;
  const lines = acceptedVerdicts(state, { branchPath: [] }).flatMap((v) => (v.surface ? [`- ${code(v.reviewer)}: ${v.surface.map(code).join(', ') || 'none'}`] : [])).join('\n');
  return lines && redactShapes(`\n\n## New public surface\n\nWhat each review declared:\n\n${lines.length > MAX_SURFACE_TEXT ? `${lines.slice(0, MAX_SURFACE_TEXT)}…` : lines}`);
}
// The title and body of the run's pull request: its newest text (PR_TEXT), else the head's commit subject and a line that names the run,
// with a run's issue's closing line first where the body's first line is not that line: there no block of the body hides it, as a block
// anywhere else could, and the surface its reviews declared last (surfaceOf);
// text: the PR_TEXT artifact's ID, if any; pictures: those the body names, null where it names none or the host takes none, which the body then says. The artifact is the watcher's own record: one that cannot be read fails the step.
function textOf(runId: string, state: RunState, head: string): { title: string; body: string; text: string | null; pictures: Pictures | null } {
  const text = state.artifacts.findLast((a) => a.kind === PR_TEXT);
  const { title, body: named, pictures = null } = text ? JSON.parse(readArtifact(runId, text.id).toString('utf8')) as { title: string; body: string; pictures?: Pictures } : { title: hookFreeGit(flowWorktree(runId))('log', '-1', '--format=%s', head).trim(), body: `Flow run ${runId} of ${state.template}.` };
  const uploads = pictures !== null && takesPictures(state.repo ?? '');
  const body = pictures === null || uploads ? named : without(named, () => 'the upload to this host is not built');
  const closings = issuesOf(state).map((n) => closingOf(state, n));
  const first = body.split(/\r\n?|\n/).filter((l) => l.trim() !== '').slice(0, closings.length).map((l) => l.trimEnd());
  return { title: redactShapes(title), body: agentPost(`${!closings.length || closings.every((c) => first.includes(c)) ? body : `${closings.join('\n')}\n\n${body}`}${surfaceOf(state)}`), text: text?.id ?? null, pictures: uploads ? pictures : null };
}
// Records that the run's pull request carries the text of PR_TEXT artifact id (PR_POSTED), or that the upload of its pictures began.
function posted(runId: string, id: string, kind = PR_POSTED, surface = '') {
  const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-pr-'));
  try {
    writeFileSync(join(tmp, 'posted'), `${id}${surface}`);
    recordArtifact(runId, { sourcePath: join(tmp, 'posted'), name: `${kind}-${id}`, kind });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
// Puts the run's newest text on its pull request pr as its body where the run has not posted it yet (PR_POSTED): a fix step's worker
// may have changed it. Where only the declared surface changed since, as by a recheck, that section alone is replaced, so the rest of the
// body and its pictures stay. A failed edit throws Unread, and the next poll tries again.
function postText(runId: string, state: RunState, pr: number) {
  const text = state.artifacts.findLast((a) => a.kind === PR_TEXT);
  const last = state.artifacts.findLast((a) => a.kind === PR_POSTED);
  const surface = surfaceOf(state), carried = last ? readArtifact(runId, last.id).toString('utf8') : '';
  if (!text || carried === `${text.id}${surface}`) return;
  const repo = state.repo ?? '';
  if (carried.startsWith(text.id)) {
    try {
      const provider = repositoryOf(repo);
      // The new section too, which a call cut off before its record may have written.
      const rest = (provider.pullRequest(repo, pr).body ?? '').replace(/\r\n?/g, '\n').replace(carried.slice(text.id.length), '').replace(surface, '');
      const end = rest.includes(AGENT_LINE) ? rest.lastIndexOf(AGENT_LINE) : rest.length;
      provider.editPullRequestBody(repo, pr, `${rest.slice(0, end).trimEnd()}${surface}\n\n${rest.slice(end)}`.trimEnd());
    } catch (e) { throw new Unread(`the declared surface of pull request #${pr} not updated: ${message(e)}`); }
    posted(runId, text.id, PR_POSTED, surface);
    return;
  }
  const { body, pictures } = textOf(runId, state, lastPush(runId)?.headSha ?? '');
  const tried = state.artifacts.some((a) => a.kind === PR_UPLOADING && a.name === `${PR_UPLOADING}-${text.id}`);
  if (pictures && !tried) posted(runId, text.id, PR_UPLOADING);
  try { if (pictures) uploadPictures(runId, repo, pr, body, pictures, tried); else repositoryOf(repo).editPullRequestBody(repo, pr, body); } catch (e) { throw new Unread(`the text of pull request #${pr} not updated: ${message(e)}`); }
  posted(runId, text.id, PR_POSTED, surface);
}
