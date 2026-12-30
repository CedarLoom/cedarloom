// A flow run's start: its journal, its branch's worktree and its plan.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveConfig } from '@cedarloom/config/config';
import { type FlowLayer, type FlowStep, FlowValidationError, type InstructionFile, labelRisk } from '@cedarloom/config/flow';
import { ANALYZE_FLOW } from '@cedarloom/config/triggers';
import type { FlowPlan } from '@cedarloom/flow/flow-plan';
import { loadChainById } from '@cedarloom/flow/flows';
import { appendEvent, recordArtifact } from '@cedarloom/flow/journal';
import { workerTools } from '@cedarloom/providers/session/registry';
import { hookFreeGit } from '@cedarloom/shared/git';
import { labelsOf } from '../common.mts';
import { SKIPS_CI } from './changes.mts';
import { resolveDecisionStart } from './decisions.mts';
import { endFlowRun, removeWorktree } from './end.mts';
import { BATCH_ISSUES, type FlowHooks, type FlowStart, flowWorktree, isFlowRun, ISSUE_BODY, newFlowRunId, reviewConfigOf, START, treeOf } from './facts.mts';
import { comparesBase, INSTRUCTIONS, planOf, plansAt, verifyRunnable } from './plan.mts';
import { unpassable } from './trust.mts';
const { sandboxOrigin } = workerTools;

// Where a run starts: head, the base commit it compares with, where it continues a branch the merge base of its head and the base;
// continued, the head it continues, else null; refs, the refspecs of the base and branch; and under a sandbox origin, the URL the plain
// provider gives a sandboxed job clone of clone, which must be HTTPS (runScript).
type At = { head: string; continued: string | null; refs: string[]; origin: string | null };
// Fetches the base of clone and branch, where given; gives where a run of them starts.
function fetchStart(clone: string, base: string, sandbox: string, branch?: string): At {
  const git = hookFreeGit(clone);
  let origin = '';
  if (sandbox !== 'none') {
    origin = sandboxOrigin(clone, git('config', '--get', 'remote.origin.url').trim(), resolveConfig({ project: clone, skipProject: true }).providers.repository);
    if (!/^https:\/\//i.test(origin)) throw new FlowValidationError(`under a sandbox, a flow run needs an HTTPS origin, as its scripts fetch over HTTPS alone, and ${clone}'s origin is none (a GitHub SSH origin is one unless the clone's git config sets core.sshCommand)`);
  }
  const refs = [base, ...(branch === undefined ? [] : [branch])].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`);
  git('fetch', '--quiet', 'origin', ...refs);
  const tip = git('rev-parse', '--verify', `refs/remotes/origin/${base}^{commit}`).trim();
  const continued = branch === undefined ? null : git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  let head = tip;
  if (continued !== null) {
    try { head = git('merge-base', tip, continued).trim(); } catch { throw new FlowValidationError(`its branch ${branch} shares no commit with ${base}`); }
    // Its commits are pushed with the run's (verifyHead): one that keeps CI from running would fail the run at its first push.
    const skips = git('rev-list', `${head}..${continued}`).split('\n').filter(Boolean).find((id) => { const c = git('cat-file', 'commit', id); return SKIPS_CI.test(c.slice(c.indexOf('\n\n'))); });
    if (skips !== undefined) throw new FlowValidationError(`its branch ${branch} holds commit ${skips}, which keeps CI from running`);
  }
  return { head, continued, refs, origin: sandbox === 'none' ? null : origin };
}
// Makes tree the run's worktree at the head at gives: a linked worktree of clone, or under a sandbox a repository of its own with at's
// origin and the objects of the base and branch alone.
function addWorktree(clone: string, tree: string, { head, continued, refs, origin }: At) {
  const git = hookFreeGit(clone);
  if (origin === null) {
    git('worktree', 'add', '--detach', tree, continued ?? head);
    return;
  }
  const top = git('rev-parse', '--show-toplevel').trim();
  git('init', '--quiet', tree);
  try {
    const own = hookFreeGit(tree);
    own('remote', 'add', 'origin', origin);
    own('fetch', '--quiet', '--no-tags', top, ...refs.map((r) => r.replace('refs/heads/', 'refs/remotes/origin/')));
    own('checkout', '--quiet', '--detach', continued ?? head);
  } catch (e) {
    rmSync(tree, { recursive: true, force: true });
    throw e;
  }
}

// Whether a run of steps starts without a class: a ticket without a risk label gets its class from the run's triage step (class.mts
// settleTicket); a batch and a run that follows another keep their own.
const isUnclassed = (start: FlowStart, steps: readonly FlowStep[]) => start.issue !== null && !start.batch && !start.chain && labelRisk(start.labels, [labelsOf(start.repo).risk]) === null && steps.some((s) => s.kind === 'script' && s.script === 'triage');

// Starts a flow run of start's issue, which advanceFlowRun runs; gives its id. A template it cannot run, or a worktree it cannot add,
// throws with no run recorded; a run whose issue body or start (START) is not recorded ends failed.
export function startFlowRun(given: FlowStart, hooks: FlowHooks = {}): string {
  const chained = given.links === undefined ? loadChainById(given.template, { project: null }) : null;
  // A chain's next flows start on the issues its runs file or work on: a start of no issue has none to go on with.
  if (chained !== null && given.issue === null) throw new FlowValidationError(`flow chain ${chained.chain.id} starts on an issue, and this start has none`);
  const start = chained === null ? given : { ...given, template: chained.chain.chain[0]!, links: { of: chained.chain.id, next: chained.chain.chain.slice(1) } };
  // Its step reads this machine's data and its drafts become issues: a trigger's flow is the owner's, a flow.select rule may be a repository's.
  if (start.template === ANALYZE_FLOW && start.trigger === undefined) throw new FlowValidationError(`${ANALYZE_FLOW} starts from a flow trigger that names it, never from flow.select or flow.default`);
  const runId = start.runId ?? newFlowRunId();
  if (!isFlowRun(runId)) throw new Error(`${runId}: not a flow run's id`);
  const tree = flowWorktree(runId);
  const at = fetchStart(start.clone, start.base, start.sandbox, start.continues ? start.branch : undefined), { head, continued, origin } = at;
  // A run whose workers run outside a sandbox passes no owner or spec gate, so neither it nor a chain with such a flow starts;
  // hooks.approve answers a gate itself. The flows are those of the base commit, as the gates such a run is judged by are (trust.mts
  // plansHad), and a run without a class yet is judged at critical.
  if (start.sandbox === 'none' && !hooks.approve) {
    const from = { clone: start.clone, ref: head, repo: start.repo, gates: reviewConfigOf(start.config).gates };
    const risk = plansAt([start.template], from, start.risk).some((p) => isUnclassed(start, p.steps)) ? 'critical' : start.risk;
    for (const plan of plansAt([start.template, ...(start.links?.next ?? [])], from, risk)) {
      verifyRunnable(plan.template, plan.steps, start.sandbox);
      const why = unpassable(plan, (plan.template === start.template ? start.step : undefined) ?? plan.entry);
      if (why) throw new FlowValidationError(why);
    }
  }
  addWorktree(start.clone, tree, at);
  let planHash: string, baseTree: string | null, instructions: InstructionFile[], unclassed: boolean;
  try {
    let plan: FlowPlan;
    let layer: FlowLayer;
    ({ plan, planHash, layer, instructions } = planOf(start.template, tree, start.repo, start.risk, start.step, start.sandbox, true));
    // The pick read a project template from the base branch: a run whose worktree, a continued branch, holds other flow files follows none of them.
    if (layer === 'project') {
      const git = hookFreeGit(tree), flowsAt = (rev: string) => { try { return git('rev-parse', '--verify', `${rev}:.cedarloom/flows`).trim(); } catch { return ''; } };
      // A branch behind a base that changed them holds the files of its merge base, which changes nothing.
      if (flowsAt('HEAD') !== flowsAt(`refs/remotes/origin/${start.base}`) && flowsAt('HEAD') !== flowsAt(head)) throw new FlowValidationError(`template ${start.template} is a project template, and ${start.branch} changes .cedarloom/flows against ${start.base}`);
    }
    unclassed = isUnclassed(start, plan.steps);
    baseTree = comparesBase(plan.steps) ? treeOf(start.clone, head) : null;
  } catch (e) {
    removeWorktree(tree);
    throw e;
  }
  // A start the journal refuses leaves no worktree behind.
  try {
    appendEvent(runId, { event: 'run.started', repo: start.repo, template: start.template, risk: unclassed ? null : start.risk, issue: start.issue, ...(start.tracker === undefined ? {} : { tracker: start.tracker, ...(start.key ? { key: true as const } : {}) }), ...(start.queued ? { queued: true as const } : {}), ...(start.retry ? { retry: true as const } : {}), ...(start.batch ? { batch: { issues: start.batch.issues.map((i) => i.number), hardFiles: start.batch.hardFiles } } : {}), pr: null, branch: start.branch, taskKeys: start.taskKeys, planHash, ...(start.step === undefined ? {} : { entry: start.step }), ...(start.trigger === undefined ? {} : { trigger: start.trigger.name, dedupKey: start.trigger.dedupKey, triggerEvent: start.trigger.event }), ...(start.chain === undefined ? {} : { parentRunId: start.chain.parentRunId, chainDepth: start.chain.depth }), ...(start.links === undefined ? {} : { chainOf: start.links.of, ...(start.links.next.length ? { next: start.links.next } : {}) }), ...(start.models && Object.keys(start.models).length ? { models: start.models } : {}) });
  } catch (e) {
    removeWorktree(tree);
    throw e;
  }
  try {
    const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-flow-'));
    try {
      const decisions = resolveDecisionStart(start, `refs/remotes/origin/${start.base}`, runId);
      writeFileSync(join(tmp, 'issue.md'), start.body);
      recordArtifact(runId, { sourcePath: join(tmp, 'issue.md'), name: 'issue.md', kind: ISSUE_BODY });
      if (start.batch) {
        writeFileSync(join(tmp, 'batch-issues.json'), JSON.stringify(start.batch.issues));
        recordArtifact(runId, { sourcePath: join(tmp, 'batch-issues.json'), name: 'batch-issues.json', kind: BATCH_ISSUES });
      }
      writeFileSync(join(tmp, START), JSON.stringify({ sandbox: start.sandbox, baseBranch: start.base, base: head, continued, baseTree, labels: start.labels, origin, ...(start.stack === undefined ? {} : { stack: start.stack }), review: reviewConfigOf(start.config), files: start.files, clone: start.clone, decisions, ...(start.alerts ? { alerts: start.alerts } : {}), ...(start.retries === undefined ? {} : { retries: start.retries }), ...(start.red ? { red: start.red } : {}), ...(start.closed ? { closed: true } : {}), ...(start.title === undefined ? {} : { title: start.title }) }));
      recordArtifact(runId, { sourcePath: join(tmp, START), name: START, kind: 'run-start' });
      if (instructions.length) {
        writeFileSync(join(tmp, INSTRUCTIONS), JSON.stringify(Object.fromEntries(instructions.map((i) => [i.file, { sha256: i.sha256, text: i.text }]))));
        recordArtifact(runId, { sourcePath: join(tmp, INSTRUCTIONS), name: INSTRUCTIONS, kind: 'instructions' });
      }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } catch (e) {
    endFlowRun(runId, 'failed', `the run's start was not recorded: ${(e as Error).message.split('\n')[0] ?? ''}`, hooks);
  }
  return runId;
}
