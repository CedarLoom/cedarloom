// A flow run's decision record: who decides, the owner's answer and the file.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DecisionTarget, LABELS, resolveConfig } from '@cedarloom/config/config';
import { type FlowStep, FlowValidationError, isAgentStep } from '@cedarloom/config/flow';
import { changedDecisionRecord, DECISION_CHANGE_QUESTION, DECISION_FILE, DECISION_RECORD_KIND, type DecisionGroup, decisionHeaderLines, decisionPath, type DecisionRecord, decisionSlug, type DecisionStart, extractIssueNumbers, findGroupDecisionInGit, isApprovedDecisionAnswer, listDecisionFilesAt, needsDecisionAsk, nextDecisionNumber, parseRecordIssues, readDecisionBlobAt, recordMatchesGroup, renderDecisionRecord, titleFromBody } from '@cedarloom/flow/decisions';
import { appendEvent, listRuns, type QuestionState, readArtifact, type RunState } from '@cedarloom/flow/journal';
import { escaped } from '@cedarloom/shared/child';
import { hookFreeGit, hookFreeGitBatch } from '@cedarloom/shared/git';
import { authorLogin, writers } from '@cedarloom/shared/precheck';
import { choiceIn, QUESTION, quote } from '@cedarloom/shared/question';
import type { Answer, Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { agentPost, byAgent } from '@cedarloom/shared/thread';
import { issueLoginAt } from '../branch-rules.mts';
import { answerByline } from '../byline.mts';
import { type Config, labelsOf, log, message, namesOf, ownerLabel, ownerLift, repositoryOf, trackerOf } from '../common.mts';
import { appBotOf, type IssueTrust, issueTrust } from '../issue-trust.mts';
import { questionComment } from '../merge/comments.mts';
import { refOf } from '../queue.mts';
import type { Text } from '../records/pull-request.mts';
import { replies } from '../watch.mts';
import { ownChanges } from './changes.mts';
import { bodyOf, decisionRecordField, type FlowHooks, type FlowStart, isFlowRun, issueHome, lastPush, recordJson, rethrowGit, runStart } from './facts.mts';
import { runPlan } from './plan.mts';

const MAX_GROUP_ISSUES = 20;
const DEFAULT_ASK: Record<Risk, Answer> = { low: 'ask', medium: 'ask', high: 'ask', critical: 'ask' };
const isSpecStep = (s: FlowStep) => isAgentStep(s) && (s.role === 'spec' || (s.kind === 'skill' && s.skill === 'spec'));

// Step IDs of all spec steps in steps (including parallel branches).
function specStepIds(steps: readonly FlowStep[]): Set<string> {
  const ids = new Set<string>();
  for (const s of steps) {
    if (s.kind === 'parallel') for (const b of s.branches) for (const id of specStepIds(b.steps)) ids.add(id);
    else if (isSpecStep(s)) ids.add(s.id);
  }
  return ids;
}

// Whether steps (including parallel branches) contain a spec step.
const planHasSpec = (steps: readonly FlowStep[]): boolean => specStepIds(steps).size > 0;

// Resolves the group of issues linked to issue by blocked-by/blocking dependencies or listed together in a trusted cl:plan issue.
function resolveDecisionGroup(repo: string, issue: number, planLabel: string, cfg: Pick<Config, 'trustedAuthors' | 'providers'>): DecisionGroup | null {
  const members = new Set<number>([issue]);
  const queue = [issue];
  const tracker = trackerOf(repo);
  while (queue.length && members.size < MAX_GROUP_ISSUES) {
    const cur = queue.shift()!;
    const linked: { repo: string; number: number }[] = [];
    try { linked.push(...tracker.blockers(repo, cur, false)); } catch { /* tracker lacks blockers or offline */ }
    try { linked.push(...tracker.blocking(repo, cur)); } catch { /* tracker lacks blocking or offline */ }
    for (const b of linked) {
      if (typeof b?.repo !== 'string' || typeof b?.number !== 'number' || !sameRepo(b.repo, repo) || members.has(b.number) || members.size >= MAX_GROUP_ISSUES) continue;
      members.add(b.number);
      queue.push(b.number);
    }
  }
  let plan: number | undefined;
  let plans: { number: number; body: string }[] = [];
  try { plans = tracker.list(repo, { state: 'all', label: planLabel, limit: 100 }); } catch { plans = []; }
  let trust: IssueTrust | undefined;
  for (const p of plans) {
    const listed = extractIssueNumbers(repo, p.body);
    if (!listed.some((n) => members.has(n))) continue;
    // Verify that the cl:plan issue's text counts before joining issues into a group.
    let verified = false;
    try {
      trust ??= issueTrust({ repo, home: repo, cfg, appBot: appBotOf(cfg), writes: writers((login) => repositoryOf(repo).permission(repo, login)) });
      const item = tracker.read(repo, p.number, true);
      verified = !item.pullRequest && sameRepo(item.repo, repo) && trust.counts(item);
    } catch { verified = false; }
    if (!verified) continue;
    plan ??= p.number;
    for (const n of listed) if (members.size < MAX_GROUP_ISSUES) members.add(n);
  }
  if (members.size <= 1 && plan === undefined) return null;
  return { issues: [...members].sort((a, b) => a - b), ...(plan === undefined ? {} : { plan }) };
}

// Finds an earlier open or shipped flow run's recorded decision-record artifact matching group in repo.
// Failed, stopped or escalated ended runs are ignored so abandoned attempts never suppress a group's decision record.
function findGroupDecisionInRuns(repo: string, group: DecisionGroup, excludeRunId?: string): DecisionRecord | null {
  const runs = listRuns({ only: isFlowRun }).runs
    .filter((r) => r.runId !== excludeRunId && sameRepo(r.repo, repo) && (r.status === 'open' || r.outcome === 'merged' || r.outcome === 'done'))
    .sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
  for (const r of runs) {
    const art = r.artifacts.findLast((a) => a.kind === DECISION_RECORD_KIND);
    if (!art) continue;
    try {
      const rec = decisionRecordField(JSON.parse(readArtifact(r.runId, art.id).toString('utf8')));
      if (rec && recordMatchesGroup(rec, group)) return rec;
    } catch { /* ignore unreadable artifact */ }
  }
  return null;
}

// Resolves decision record settings, group membership, and any existing group decision record at run start.
export function resolveDecisionStart(start: FlowStart, baseRef: string, runId: string): DecisionStart {
  const target: DecisionTarget = start.config.decisions?.target ?? 'off';
  const ask: Record<Risk, Answer> = start.config.answers?.questions ?? DEFAULT_ASK;
  if (target !== 'repo') return { target: 'off', group: null, existing: null, ask };
  const group = start.issue !== null && start.tracker === undefined
    ? resolveDecisionGroup(start.repo, start.issue, start.config.labels?.plan ?? LABELS.plan, { trustedAuthors: start.config.trustedAuthors ?? [], providers: namesOf(start.repo) })
    : null;
  let existing: DecisionRecord | null = null;
  if (group) {
    existing = findGroupDecisionInGit(hookFreeGit(start.clone), baseRef, start.repo, group)
      ?? findGroupDecisionInRuns(start.repo, group, runId);
  }
  return { target, group, existing, ask };
}

// Returns the run's decision state, checking earlier runs if a group record appeared after start.
export function decisionStateOf(state: RunState): DecisionStart | null {
  const dec = runStart(state).decisions;
  if (!dec || dec.target !== 'repo') return dec;
  if (dec.existing === null && dec.group !== null) {
    const found = findGroupDecisionInRuns(state.repo ?? '', dec.group, state.runId);
    if (found) return { ...dec, existing: found };
  }
  return dec;
}

// What a decision record holds of the run's issue: its reference, its text and the record's title. An outside tracker's issue gives its
// reference alone, as its text may be private and the record is committed to the repository.
export function decisionIssue(state: RunState): { issue: string | null; body: string; title: string } {
  const issue = state.issue === null ? null : refOf(issueHome(state), state.issue, state.key);
  const body = state.tracker === null ? bodyOf(state) : '';
  return { issue, body, title: titleFromBody(body, (state.tracker === null ? state.branch : issue) ?? state.runId) };
}

// Whether state's run should write a new numbered decision record under docs/decisions/.
export function owesDecisionRecord(state: RunState, dec: DecisionStart | null): boolean {
  if (!dec || dec.target !== 'repo' || dec.existing !== null) return false;
  if (state.risk === 'critical' || dec.group !== null) return true;
  try { return planHasSpec(runPlan(state).steps); } catch (e) { rethrowGit(e); return false; }
}

// Throws where a commit of the run that is not on origin yet touches docs/decisions/ other than to write own, the watcher's record: on an
// outside tracker's issue the worker's file may hold the issue's private text, which the push would publish with the commit, also where
// a later commit takes it back.
function onlyOwnRecord(runId: string, state: RunState, git: (...args: string[]) => string, own: DecisionRecord | null) {
  const { base, baseBranch, continued } = runStart(state), folder = 'docs/decisions/';
  const known = [lastPush(runId)?.headSha ?? continued ?? base, baseBranch === null ? null : `refs/remotes/origin/${baseBranch}`].filter((c) => c !== null);
  for (const commit of git('rev-list', '--full-history', 'HEAD', ...known.map((c) => `^${c}`), '--', folder).split('\n').filter(Boolean)) {
    const paths = git('diff-tree', '--root', '-r', '-c', '--no-renames', '--no-commit-id', '--name-only', '-z', commit, '--', folder).split('\0').filter(Boolean);
    // The file's name stays out of the reason, as it may hold the issue's words.
    if (paths.some((p) => p !== own?.path || readDecisionBlobAt(git, commit, p) !== own.content)) throw new Error(`commit ${commit.slice(0, 12)} changes a file under ${folder}, but on an outside tracker's issue the watcher alone writes the record, as the issue's text may be private: take the change out of the branch's history`);
  }
}

// Commits one numbered decision record under docs/decisions/ into tree via git plumbing when the run owes one and has not added one yet,
// and records or refreshes the decision-record artifact so later runs of its group can read and follow it. On an outside tracker's issue
// only the watcher writes the record (onlyOwnRecord).
export function ensureDecisionRecord(runId: string, state: RunState, tree: string, stepId: string, stepSummary?: string | null) {
  const dec = decisionStateOf(state);
  if (!owesDecisionRecord(state, dec)) return;
  const { base, continued } = runStart(state);
  if (base === null) return;
  const { issue, body, title } = decisionIssue(state);
  const git = hookFreeGit(tree);
  const prev = state.artifacts.findLast((a) => a.kind === DECISION_RECORD_KIND);
  let last: DecisionRecord | null = null;
  try { if (prev) last = decisionRecordField(JSON.parse(readArtifact(runId, prev.id).toString('utf8'))); } catch { /* refresh unreadable artifact */ }
  if (state.tracker !== null) onlyOwnRecord(runId, state, git, last);
  // On an outside tracker's issue, the record the run wrote, else one the branch it continues added.
  const added = state.tracker !== null && last !== null && readDecisionBlobAt(git, 'HEAD', last.path) !== null ? [last.path] :
    git('diff', '--name-only', '--diff-filter=A', '-z', base, state.tracker === null ? 'HEAD' : continued ?? base).split('\0').filter((p) => DECISION_FILE.test(p));
  const record = (path: string, content: string) => {
    if (last && last.path === path && last.content === content) return;
    const parsed = parseRecordIssues(state.repo ?? '', content);
    const issues = [...new Set([...(dec!.group?.issues ?? []), ...(state.issue === null || state.tracker !== null ? [] : [state.issue]), ...parsed.issues])].sort((a, b) => a - b);
    const plan = dec!.group?.plan ?? parsed.plan;
    recordJson(runId, 'decision-record.json', DECISION_RECORD_KIND, stepId, { path, content, issues, ...(plan === undefined ? {} : { plan }) });
  };
  if (added.length) {
    const content = readDecisionBlobAt(git, 'HEAD', added[0]!);
    if (content === null) throw new Error(`${added[0]} is not a valid decision record (symlink or over size limit)`);
    if (dec!.group !== null && !recordMatchesGroup(parseRecordIssues(state.repo ?? '', content), dec!.group)) {
      const expected = decisionHeaderLines(state.repo ?? '', issue, dec!.group).join(' and ');
      throw new Error(`${added[0]} lacks the group header (${expected}) before its first ## heading`);
    }
    record(added[0]!, content);
    return;
  }
  const existing = listDecisionFilesAt(git, 'HEAD');
  const num = nextDecisionNumber(existing);
  const path = decisionPath(existing, title);
  let specs = new Set<string>();
  try { specs = specStepIds(runPlan(state).steps); } catch (e) { rethrowGit(e); specs = new Set<string>(); }
  const specSummary = state.steps.findLast((s) => specs.has(s.step) && s.status !== 'running' && s.summary)?.summary ?? null;
  const buildSummary = stepSummary || (state.steps.findLast((s) => s.status !== 'running' && s.summary)?.summary ?? null);
  const content = renderDecisionRecord({ number: num, title, repo: state.repo ?? '', issue, group: dec!.group, body, specSummary, buildSummary });
  const head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  const blobOid = hookFreeGitBatch(tree)(['hash-object', '-w', '--stdin'], content).toString('utf8').trim();
  const idxDir = mkdtempSync(join(tmpdir(), 'cedarloom-adr-'));
  let newTree: string;
  try {
    const idxGit = hookFreeGit(tree, undefined, undefined, { GIT_INDEX_FILE: join(idxDir, 'index') });
    idxGit('read-tree', head);
    idxGit('update-index', '--add', '--cacheinfo', '100644', blobOid, path);
    newTree = idxGit('write-tree').trim();
  } finally { rmSync(idxDir, { recursive: true, force: true }); }
  let hasAuthor = false;
  let sign = false;
  try { hasAuthor = Boolean(git('config', 'user.name').trim() && git('config', 'user.email').trim()); } catch { hasAuthor = false; }
  try { sign = git('config', '--bool', 'commit.gpgsign').trim() === 'true'; } catch { sign = false; }
  const identity = hasAuthor ? [] : ['-c', 'user.name=CedarLoom', '-c', 'user.email=cedarloom@users.noreply.github.com'];
  const commit = git(...identity, 'commit-tree', ...(sign ? ['-S'] : []), newTree, '-p', head, '-m', `docs(decisions): record ${String(num).padStart(4, '0')} ${decisionSlug(title)}`).trim();
  // Recorded first: a watcher stopped before the merge writes the record again, one stopped after it takes the commit for its own.
  record(path, content);
  git('merge', '--quiet', '--ff-only', commit);
}

const postDecisionQuestion = (runId: string, repo: string, issue: number, prompt: string, recordPath: string) => {
  ownerLabel(repo, issue, 'issue', `flow run ${runId} asked to change ${recordPath}`);
  trackerOf(repo).comment(repo, issue, agentPost(questionComment({
    text: prompt,
    options: { A: { label: 'Approve decision change' }, B: { label: 'Keep existing decision' } },
    recommended: 'B',
    why: 'Changing a settled group decision needs your confirmation.',
  })));
};

// The newest question the watcher asked on issue n of repo, of those that are asks, null where none is there or its text no longer counts, and
// the replies to it that do (issue-trust.mts answers). known: the watcher's logins, where they were read.
const unheard = new Set<string>();
export function questionOn(repo: string, n: number, cfg: Pick<Config, 'trustedAuthors' | 'providers'>, known: Parameters<typeof issueLoginAt>[1], asks: (t: Text) => boolean = () => true): { question: Text; replies: Text[] } | null {
  const self = authorLogin(issueLoginAt(repo, known));
  const trust = issueTrust({ repo, home: repo, cfg, writes: writers((login) => repositoryOf(repo).permission(repo, login)) });
  const posts: Text[] = trackerOf(repo).comments(repo, n, false).map((c) => ({ ...c, kind: 'comment', body: c.body ?? '' }));
  const question = posts.filter((t) => authorLogin(t.author) === self && byAgent(t.body) && t.body.startsWith(QUESTION) && asks(t)).at(-1);
  if (!question || !trust.edits(question)) return null;
  for (const t of replies(posts, (t) => !trust.edits(t) && trust.answers({ ...t, editors: [] }), question)) {
    if (!unheard.has(t.url)) log(`${repo}#${n}: the reply ${t.url} was edited by an account whose text does not count, so it answers nothing: write it as a new comment`, 'warn');
    unheard.add(t.url);
  }
  return { question, replies: replies(posts, trust.answers, question) };
}
// The newest comment on issue n of repo in which the watcher asked the run's question asked, null where none is there, and the last reply to it.
export function askedOf(repo: string, n: number, asked: Pick<QuestionState, 'prompt' | 'askedAt'>): { question: Text; reply: Text | undefined } | null {
  const askedAt = Date.parse(asked.askedAt), quoted = quote(asked.prompt);
  const { trustedAuthors, providers } = resolveConfig({ project: null, repo, skipProject: true });
  const found = questionOn(repo, n, { trustedAuthors, providers }, {}, (t) => t.body.includes(quoted) && (Number.isNaN(askedAt) || Date.parse(t.at) >= askedAt - 60_000));
  return found && { question: found.question, reply: found.replies.at(-1) };
}
// What question.answered records of a reply: who wrote it and the start of its text on one line.
export const replyFields = (reply: Text) => ({ ...(reply.author ? { actor: reply.author } : {}), text: escaped(reply.body, ' ').trim().slice(0, 1000) });

// Polls the run's issue for a trusted owner reply to this open decision-change question and records question.answered in the journal.
// If the question comment was not yet posted (e.g. a transient failure when asked), posts it once on poll so the run never stalls silently.
export function pollDecisionAnswer(runId: string, state: RunState): boolean {
  const repo = state.repo ?? '';
  const open = state.questions[DECISION_CHANGE_QUESTION];
  if (!repo || state.issue === null || state.tracker !== null || open?.status !== 'open') return false;
  try {
    const asked = askedOf(repo, state.issue, open);
    if (!asked) {
      const dec = decisionStateOf(state);
      if (dec?.existing) {
        try { postDecisionQuestion(runId, repo, state.issue, open.prompt, dec.existing.path); } catch (e) { log(`${repo}#${state.issue}: decision-change question not posted: ${message(e)}`, 'warn'); }
      }
      return false;
    }
    const { question, reply } = asked;
    if (!reply) return false;
    const picked = choiceIn(question.body, reply.body);
    const fallback = escaped(reply.body.trim().split('\n')[0] ?? '', ' ').trim().slice(0, 200);
    const answer = picked ? picked.label : fallback || 'rejected';
    appendEvent(runId, { event: 'question.answered', questionId: DECISION_CHANGE_QUESTION, answer, ...replyFields(reply), ...answerByline(repo, reply.author ?? undefined) });
    try { ownerLift(repo, state.issue, 'issue'); } catch (e) { log(`${repo}#${state.issue}: ${labelsOf(repo).needsHuman} not removed after decision answer: ${message(e)}`, 'warn'); }
    return true;
  } catch (e) {
    log(`${repo}#${state.issue}: the answer to the decision-change question not read: ${message(e)}`, 'warn');
    return false;
  }
}

// Checks whether a later run of a decision group changes its settled decision record (or adds another ADR). When the configured autonomy
// level asks at the run's risk class, asks the owner once via question.asked in the run journal, posts on the issue, and waits until answered.
export function checkDecisionChange(runId: string, state: RunState, tree: string, stepId: string, hooks: FlowHooks, changeNote?: string): 'ok' | 'pending' | 'rejected' {
  const dec = decisionStateOf(state);
  if (!dec || dec.target !== 'repo' || !dec.existing) return 'ok';
  const asked = state.questions[DECISION_CHANGE_QUESTION];
  const trusted = () => {
    const why = hooks.untrusted?.(state);
    if (why) throw new FlowValidationError(`decision change: ${why}, so its decision would not be the owner's alone`);
  };
  if (asked) {
    if (asked.status === 'open') return 'pending';
    trusted();
    return isApprovedDecisionAnswer(asked.answer) ? 'ok' : 'rejected';
  }
  const rawNote = typeof changeNote === 'string' ? changeNote.trim() : '';
  const cleanNote = rawNote ? escaped(rawNote, ' ').trim().slice(0, 500) : '';
  let changed = cleanNote.length > 0;
  if (!changed) {
    const { base, baseTree } = runStart(state);
    if (base !== null && baseTree !== null) {
      const head = hookFreeGit(tree)('rev-parse', '--verify', 'HEAD^{commit}').trim();
      const { files } = ownChanges(tree, state, head);
      changed = changedDecisionRecord(files, dec.existing.path);
    }
  }
  if (!changed) return 'ok';
  if (!needsDecisionAsk(dec.ask, state.risk ?? 'critical')) return 'ok';
  // No answer would count, so none is asked for.
  trusted();
  const prompt = `Change settled group decision record ${dec.existing.path}${cleanNote ? `: ${cleanNote}` : ''}?`;
  appendEvent(runId, {
    event: 'question.asked',
    questionId: DECISION_CHANGE_QUESTION,
    prompt,
    options: ['Approve decision change', 'Keep existing decision'],
    step: stepId,
  });
  if (state.repo !== null && state.issue !== null && state.tracker === null) {
    try { postDecisionQuestion(runId, state.repo, state.issue, prompt, dec.existing.path); } catch (e) { log(`${state.repo}#${state.issue}: decision-change question not posted: ${message(e)}`, 'warn'); }
  }
  return 'pending';
}
