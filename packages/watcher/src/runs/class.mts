// What a flow run takes over from its ticket before the first step that every ticket gets, once its steps with a when ran or were skipped:
// the ticket's class, its text, and whether another run builds it.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FlowValidationError, labelRisk, whenOf } from '@cedarloom/config/flow';
import type { FlowPlan } from '@cedarloom/flow/flow-plan';
import { appendEvent, recordArtifact, type RunState } from '@cedarloom/flow/journal';
import { writers } from '@cedarloom/shared/precheck';
import { rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type Config, labelsOf, log, message, repoConfig, repositoryOf, sameLabel, trackerOf } from '../common.mts';
import { issueTrust } from '../issue-trust.mts';
import { bodyOf, type FlowHooks, ISSUE_BODY, issueHome, runStart } from './facts.mts';
import { pickAt, pickFlow } from './plan.mts';

// Why the run gives its ticket back to its start instead of building it, or null: with the class its triage set or the text its refine step
// wrote, another flow or a step of its own is picked (pickFlow), or flow.batch may group the ticket. Only a run that a ready ticket started alone
// goes back, and only where the ticket's labels gained the class or lost the refine label since, so the next start finds nothing left to go
// back for: where the pick fails, that start holds the ticket and says why. A ticket whose class was taken off again after the triage would
// go back each time, so where another flow builds critical work, as which it counts then, the run ends failed (FlowValidationError).
function returnWhy(state: RunState, cfg: Config, risk: Risk | null, now: string[]): string | null {
  const { labels: before, clone, baseBranch, stack } = runStart(state), names = labelsOf(issueHome(state));
  const classed = labelRisk(before, [names.risk]) === null;
  const refined = before.some((l) => sameLabel(l, names.refine)) && !now.some((l) => sameLabel(l, names.refine));
  if (!(classed || (refined && risk !== null)) || state.trigger !== null || state.chainOf !== null || state.chainDepth > 0 || state.entry !== null || state.batch !== null) return null;
  let other: string | null = null;
  if (clone !== null && baseBranch !== null) try {
    const { template, step } = pickFlow(cfg, 'implement', { risk: risk ?? 'critical', repo: state.repo ?? '', paths: [], labels: now }, pickAt(clone, baseBranch, state.repo ?? ''));
    if (template !== state.template || step !== undefined) other = `${template} builds this ${risk ?? 'critical'} ticket${step === undefined ? '' : ` from its step ${step}`}`;
  } catch (e) {
    if (!(e instanceof FlowValidationError)) throw e;
    other = `the flow of this ${risk ?? 'critical'} ticket cannot be picked: ${e.message}`;
  }
  if (risk === null && other !== null) throw new FlowValidationError(`the ticket has no risk label after its triage, and ${other}`);
  if (risk === null || other !== null) return other;
  return cfg.flow.batch.enabled && risk !== 'critical' && state.tracker === null && !state.queued && !state.retry && stack === null ? 'flow.batch may group it with other tickets' : null;
}

// The body of issue n of home as it is now, null where its text does not count (issue-trust.mts).
function countedText(state: RunState, home: string, n: number, appBot: string | null | undefined): string | null {
  const repo = state.repo ?? '', cfg = repoConfig(repo)?.cfg;
  if (!cfg) throw new Error('its default branch was not read');
  const trust = issueTrust({ repo, home, cfg, appBot, writes: writers((login) => repositoryOf(repo).permission(repo, login)) });
  const item = trackerOf(home).read(home, n, true);
  if (trust.waits(item)) throw new Error('a bot wrote or edited it, and the GitHub App bot login was not read');
  return trust.issue(item) ? item.body : null;
}

// Settles the run on its ticket before its first step without a when starts: null where the step starts, 'again' where the run's class changed,
// so its plan compiles anew, 'returned' where the ticket goes back to its start (run.returned), and 'wait' where the ticket was not read.
export function settleTicket(runId: string, state: RunState, plan: FlowPlan, hooks: FlowHooks): 'again' | 'returned' | 'wait' | null {
  const early = new Set(plan.steps.filter((s) => whenOf(s) !== undefined).map((s) => s.id));
  if (state.issue === null || !early.size || state.steps.some((s) => !early.has(s.step)) || (state.steps.every((s) => s.status === 'skipped') && labelRisk(runStart(state).labels, [labelsOf(issueHome(state)).risk]) !== null)) return null;
  if (state.returned !== null) return 'returned';
  const home = issueHome(state);
  try {
    const item = trackerOf(home).read(home, state.issue, false), now = item.labels.map((l) => l.name);
    const risk = labelRisk(now, [labelsOf(home).risk]);
    // Without a class even now, as where its label was taken off again, the run builds as critical.
    if (state.risk === null) {
      appendEvent(runId, { event: 'run.classified', risk: risk ?? 'critical' });
      return 'again';
    }
    if (risk !== null && rankOf(risk, RISKS) > rankOf(state.risk, RISKS)) {
      appendEvent(runId, { event: 'run.escalated', fromRisk: state.risk, toRisk: risk, reason: 'its ticket has a higher risk label now' });
      return 'again';
    }
    const cfg = hooks.pullRequest ? null : repoConfig(state.repo ?? '')?.cfg;
    if (cfg === undefined) throw new Error('its default branch was not read');
    const why = cfg ? returnWhy(state, cfg, risk, now) : null;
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
