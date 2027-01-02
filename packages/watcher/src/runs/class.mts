// What a flow run takes over from its ticket before the first step that every ticket gets, once its steps with a when ran or were skipped:
// the ticket's class, its text, and whether another run builds it.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { everyStep, type FlowStep, FlowValidationError, labelRisk, whenOf } from '@cedarloom/config/flow';
import type { Item } from '@cedarloom/contracts/tracker';
import type { FlowPlan } from '@cedarloom/flow/flow-plan';
import { appendEvent, recordArtifact, type RunState } from '@cedarloom/flow/journal';
import { writers } from '@cedarloom/shared/precheck';
import { rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type Config, type Job, labelsOf, log, message, repoConfig, repositoryOf, sameLabel, trackerOf } from '../common.mts';
import { needsYes, planWaits } from '../approve-plans.mts';
import { type IssueTrust, issueTrust } from '../issue-trust.mts';
import { awaitsYes } from '../ready.mts';
import { bodyOf, type FlowHooks, ISSUE_BODY, issueHome, runStart, startedOf } from './facts.mts';
import { higher, labelRunOf } from '../select/issue-reads.mts';
import { pickAt, pickFlow, runPlan } from './plan.mts';

// Whether a ready ticket started the run alone, at its template's entry, so the implement trigger's flow is picked for it (plan.mts pickReadyFlow).
const startedReady = (state: RunState) => state.trigger === null && state.chainOf === null && state.chainDepth === 0 && state.entry === null && state.batch === null;
// What builds a ready ticket of risk with labels now in place of the run, or null where the run does: another flow, a step of its own that a
// rule names, or no flow that can be picked.
function otherFlow(state: RunState, cfg: Config, risk: Risk, now: string[]): string | null {
  const { clone, baseBranch } = runStart(state);
  if (clone === null || baseBranch === null) return null;
  try {
    const { template, step } = pickFlow(cfg, 'implement', { risk, repo: state.repo ?? '', paths: [], labels: now }, pickAt(clone, baseBranch, state.repo ?? ''));
    return template === state.template && step === undefined ? null : `${template} builds this ${risk} ticket${step === undefined ? '' : ` from its step ${step}`}`;
  } catch (e) {
    if (!(e instanceof FlowValidationError)) throw e;
    return `the flow of this ${risk} ticket cannot be picked: ${e.message}`;
  }
}
// Why the run gives its ticket back to its start instead of building it, or null: with the class its triage set or the text its refine step
// wrote, otherFlow builds it, its build waits for the owner's yes (approve-plans.mts), or flow.batch may group it. Only a run that a ready ticket started alone goes back, and only where the ticket's
// labels gained the class or lost the refine label since, so the next start finds nothing left to go back for: where no flow can be picked, it
// holds the ticket and says why. A ticket whose class is off again after the triage would come back each time: where otherFlow builds work of the
// run's class or its build waits for the yes, the run ends failed (FlowValidationError).
function returnWhy(state: RunState, plan: FlowPlan, cfg: Config, risk: Risk | null, now: string[]): string | null {
  const { labels: before, stack } = runStart(state), names = labelsOf(issueHome(state));
  const classed = labelRisk(before, [names.risk]) === null;
  const refined = before.some((l) => sameLabel(l, names.refine)) && !now.some((l) => sameLabel(l, names.refine));
  if ((!classed && !refined) || !startedReady(state)) return null;
  if (risk === null) {
    const as = state.risk ?? 'critical';
    const other = classed && plan.steps.some((s) => s.kind === 'script' && s.script === 'triage') ? otherFlow(state, cfg, as, now) ?? (needsYes(cfg, as) ? awaitsYes(names.planAccepted) : null) : null;
    if (other !== null) throw new FlowValidationError(`the ticket has no risk label after its triage, and ${other}`);
    return null;
  }
  return otherFlow(state, cfg, risk, now) ?? (needsYes(cfg, risk) ? awaitsYes(names.planAccepted) : null) ?? (cfg.flow.batch.enabled && risk !== 'critical' && state.tracker === null && !state.queued && !state.retry && stack === null ? 'flow.batch may group it with other tickets' : null);
}

// Why the run's first build step, step, starts no worker, or null where it does: an issue the run builds, as its brief quotes it (items), waits for
// the owner's yes to its text (planWaits). Each of a batch is asked for at its own class. returns: the run gives its issues back to their
// start; a link of a chain and a ticket without a class, which would come back each time, fail it instead. Once a build step ran, none is
// asked for again, also where the run's class rises.
export function buildWaits(state: RunState, step: FlowStep, { items, trust }: { items: Item[]; trust: IssueTrust | null }, cfg: Pick<Config, 'autonomy' | 'flow' | 'sources' | 'workMode'>, jobs: Job[]): { why: string; returns: boolean } | null {
  if (trust === null || state.trigger !== null || step.writeAccess !== 'workspace' || !needsYes(cfg, 'critical') || labelRunOf(state.branch, state.issue!) !== null) return null;
  const builds = new Set(everyStep(runPlan(state).steps).filter((s) => s.writeAccess === 'workspace').map((s) => s.id));
  if (state.steps.some((s) => builds.has(s.step) && s.endedAt !== null && s.status !== 'skipped') || jobs.some((j) => j.flow?.run === state.runId && builds.has(j.flow.step))) return null;
  const home = issueHome(state);
  const waiting = items.flatMap((item) => {
    const own = labelRisk(item.labels.map((l) => l.name), [labelsOf(home).risk]), run = state.risk ?? 'critical';
    const why = planWaits(home, item, own === null ? run : state.batch === null ? higher(run, own) : own, cfg, trust);
    return why === null ? [] : [{ why: `#${item.number}: ${why}`, returns: own !== null }];
  });
  return waiting.length ? { why: waiting.map((w) => w.why).join('; '), returns: state.chainDepth === 0 && waiting.every((w) => w.returns) } : null;
}

// The runs whose class this watcher read at their ticket (settleTicket, readClass).
const classRead = new Set<string>();
// Whether the run started without a class and its journal alone gives the one it has, which a worker outside a sandbox could have written.
export const classUnread = (state: RunState, hooks: FlowHooks): boolean => state.risk !== null && state.issue !== null && !classRead.has(state.runId) && Boolean(hooks.untrusted?.(state)) && startedOf(state.runId)?.risk === null;
// Raises the class of such a run to its ticket's risk label as it is now, critical without one.
export function readClass(state: RunState) {
  const home = issueHome(state), labels = trackerOf(home).read(home, state.issue!, false).labels.map((l) => l.name);
  const risk = labelRisk(labels, [labelsOf(home).risk]) ?? 'critical';
  if (rankOf(risk, RISKS) > rankOf(state.risk!, RISKS)) appendEvent(state.runId, { event: 'run.escalated', fromRisk: state.risk!, toRisk: risk, reason: 'its ticket gives it no lower class now' });
  classRead.add(state.runId);
}

// The body of issue n of home as it is now, null where its text does not count (issue-trust.mts).
function countedText(state: RunState, home: string, n: number, appBot: string | null | undefined): string | null {
  const repo = state.repo ?? '', cfg = repoConfig(repo)?.cfg;
  if (!cfg) throw new Error('its default branch was not read');
  const trust = issueTrust({ repo, home, cfg, appBot, writes: writers((login) => repositoryOf(repo).permission(repo, login)) });
  const item = trackerOf(home).read(home, n, true);
  if (trust.waits(item)) throw new Error('a bot wrote or edited it, and the GitHub App bot login was not read');
  return trust.counts(item) ? item.body : null;
}

// Whether step waits until the run settled on its ticket: every step but one with a when that writes nothing in the worktree, as triage and
// refine are.
export const settlesFirst = (step: FlowStep) => whenOf(step) === undefined || step.writeAccess === 'workspace';
// Settles the run on its ticket before its first such step (settlesFirst) starts: null where the step starts, 'again' where the run's class changed,
// so its plan compiles anew, 'returned' where the ticket goes back to its start (run.returned), and 'wait' where the ticket was not read.
export function settleTicket(runId: string, state: RunState, plan: FlowPlan, hooks: FlowHooks): 'again' | 'returned' | 'wait' | null {
  const early = new Set(plan.steps.filter((s) => !settlesFirst(s)).map((s) => s.id));
  if (state.issue === null || !early.size || state.steps.some((s) => !early.has(s.step) && s.status !== 'skipped') || (state.steps.every((s) => s.status === 'skipped') && labelRisk(runStart(state).labels, [labelsOf(issueHome(state)).risk]) !== null)) return null;
  // Only a run that goes back at all (returnWhy): a forged entry ends no link of a chain well.
  if (state.returned !== null && startedReady(state)) return 'returned';
  const home = issueHome(state);
  try {
    const item = trackerOf(home).read(home, state.issue, false), now = item.labels.map((l) => l.name);
    const risk = labelRisk(now, [labelsOf(home).risk]);
    // Without a class even now, as where its label was taken off again, the run counts as critical.
    if (state.risk === null) {
      appendEvent(runId, { event: 'run.classified', risk: risk ?? 'critical' });
      classRead.add(runId);
      return 'again';
    }
    if (risk !== null && rankOf(risk, RISKS) > rankOf(state.risk, RISKS)) {
      appendEvent(runId, { event: 'run.escalated', fromRisk: state.risk, toRisk: risk, reason: 'its ticket has a higher risk label now' });
      return 'again';
    }
    const cfg = hooks.pullRequest ? null : repoConfig(state.repo ?? '')?.cfg;
    if (cfg === undefined) throw new Error('its default branch was not read');
    const why = cfg ? returnWhy(state, plan, cfg, risk, now) : null;
    if (why !== null) {
      appendEvent(runId, { event: 'run.returned', reason: why });
      return 'returned';
    }
    // The build's checks read the text its worker is briefed with: the refined one, or the one its owner changed. One that does not count
    // is not recorded, and fails the next agent step (briefs.mts threadOf).
    const text = item.body === bodyOf(state) ? null : countedText(state, home, state.issue, hooks.appBot);
    if (text !== null) {
      const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-flow-'));
      try {
        writeFileSync(join(tmp, 'issue.md'), text);
        recordArtifact(runId, { sourcePath: join(tmp, 'issue.md'), name: 'issue.md', kind: ISSUE_BODY });
      } finally { rmSync(tmp, { recursive: true, force: true }); }
    }
    return null;
  } catch (e) {
    if (e instanceof FlowValidationError) throw e;
    log(`${state.repo} flow run ${runId}: its ticket was not read, tried again next poll: ${message(e)}`, 'warn');
    return 'wait';
  }
}
