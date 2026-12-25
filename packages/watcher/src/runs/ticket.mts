// What a flow run writes back to its ticket: the text its refine step drafted and its risk label.
import { labelRisk, type TransitionOutcome } from '@cedarloom/config/flow';
import { STEP_PENDING } from '@cedarloom/flow/flow-exec';
import { readArtifact, type RunState } from '@cedarloom/flow/journal';
import { postedText } from '@cedarloom/providers/registry';
import type { Risk } from '@cedarloom/shared/ranks';
import { agentPost } from '@cedarloom/shared/thread';
import { addLabel, dropLabel, labelsOf, log, message, namesOf, trackerOf } from '../common.mts';
import { fenced } from '../merge/comments.mts';
import { higher } from '../select/issue-reads.mts';
import { runDraft } from './draft.mts';
import { issueHome, recordJson } from './facts.mts';
import { runPlan } from './plan.mts';

export type Text = { title: string; body: string };
const READ = 'ticket-read';
const CHANGED = 'the ticket was changed while the run refined it, so nothing was written';
const same = (a: Text, b: Text) => a.title.trim() === b.title.trim() && a.body.replaceAll('\r\n', '\n').trim() === b.body.replaceAll('\r\n', '\n').trim();

// Records the ticket's text as step's worker is briefed with it, in a run whose plan writes the ticket (write-ticket), which then
// overwrites that text alone.
export function recordRead(state: RunState, step: string, ticket: Text) {
  if (runPlan(state).steps.some((s) => s.kind === 'script' && s.script === 'write-ticket')) recordJson(state.runId, `ticket-read-${step}.json`, READ, step, ticket);
}

// Gives issue n of home, which has the labels has, the risk label of risk or keeps its higher one.
function raiseRisk(home: string, n: number, has: readonly string[], risk: Risk) {
  const prefix = labelsOf(home).risk, now = labelRisk(has, [prefix]);
  if (now !== null && higher(now, risk) === now) return;
  addLabel(home, n, 'issue', `${prefix}:${risk}`);
  for (const l of has) if (now !== null && labelRisk([l], [prefix]) === now) dropLabel(home, n, 'issue', l);
}

// Runs the write-ticket step once more, each write only where the ticket lacks it, so a stopped one goes on: ok, rejected where the
// ticket changed since the draft's worker read it, and pending while the tracker does not answer.
export function writeTicket(state: RunState, step: string): { outcome: TransitionOutcome; output?: unknown } | typeof STEP_PENDING {
  const n = state.issue, home = issueHome(state);
  if (n === null) return { outcome: 'ok', output: 'the run has no ticket to write' };
  const draft = runDraft(state)?.ticket, art = state.artifacts.findLast((a) => a.kind === READ);
  if (!draft || !art) return { outcome: 'fail', output: `the run has no ${draft ? 'record of the text its draft was made from' : 'draft of the ticket'}` };
  try {
    const read = JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as Text;
    const item = trackerOf(home).read(home, n, false), has = item.labels.map((l) => l.name), names = labelsOf(home);
    // As the tracker will hold it, so the next poll finds it written.
    const text = { title: draft.title ?? read.title, body: postedText(namesOf(home).issues, draft.body) };
    const risk = draft.risk ?? labelRisk(has, [names.risk]);
    if (risk === null) return { outcome: 'fail', output: 'the draft names no risk class, and the ticket has no risk label' };
    if (!same(item, text)) {
      if (!same(item, read)) {
        // Else the owner's text is refined again once they lift their label.
        dropLabel(home, n, 'issue', names.refine);
        return { outcome: 'rejected', output: CHANGED };
      }
      trackerOf(home).edit(home, n, text);
    }
    raiseRisk(home, n, has, risk);
    const heading = `CedarLoom flow run ${state.runId} refined this ticket.`;
    if (!trackerOf(home).comments(home, n, false).some((c) => c.body?.includes(heading))) {
      const what = state.steps.findLast((s) => s.summary)?.summary;
      trackerOf(home).comment(home, n, agentPost(`${heading}${what ? ` What changed:\n\n${fenced(what)}` : ''}`));
    }
    dropLabel(home, n, 'issue', names.refine);
    return { outcome: 'ok' };
  } catch (e) {
    log(`${state.repo} flow run ${state.runId} step ${step}: tried again next poll: ${message(e)}`, 'warn');
    return STEP_PENDING;
  }
}
// What the owner reads where the run ended as its ticket changed under its refine step, null for any other end.
export const rewrittenNote = (state: RunState): string | null => (state.steps.at(-1)?.transition === 'rejected' && state.steps.at(-1)?.step === writeStep(state) ? `${CHANGED[0]!.toUpperCase()}${CHANGED.slice(1)}. Add \`${labelsOf(issueHome(state)).refine}\` to have your text refined.` : null);
const writeStep = (state: RunState) => { try { return runPlan(state).steps.find((s) => s.kind === 'script' && s.script === 'write-ticket')?.id; } catch { return undefined; } };
