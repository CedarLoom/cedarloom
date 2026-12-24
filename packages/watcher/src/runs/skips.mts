// Whether a flow run skips a step by its when (packages/config/src/flow-when.mts), from the labels its ticket has as the step's turn comes.
import { type StepWhen, whenUnmet } from '@cedarloom/config/flow';
import type { RunState } from '@cedarloom/flow/journal';
import { labelsOf, trackerOf } from '../common.mts';
import { issueHome, runStart } from './facts.mts';

// The output of a step the run skipped, with why, which the runner records as the step's end.
export class Skipped {
  readonly why: string;
  constructor(why: string) { this.why = why; }
}

// The labels of the run's ticket now, those of its start for a run of no ticket. The ready and session labels count as they were at the run's start,
// as its claim swaps them.
function ticketLabels(state: RunState): string[] {
  if (state.issue === null) return runStart(state).labels;
  const home = issueHome(state), names = labelsOf(home);
  const claims = new Set([names.ready, names.session].map((l) => l.toLowerCase()));
  const now = trackerOf(home).read(home, state.issue, false).labels.map((l) => l.name);
  return [...now.filter((l) => !claims.has(l.toLowerCase())), ...runStart(state).labels.filter((l) => claims.has(l.toLowerCase()))];
}

// Why the run skips a step with when, or null where the step runs. Throws where the ticket cannot be read.
export const skipWhy = (state: RunState, when: StepWhen): string | null => whenUnmet(when, ticketLabels(state), labelsOf(issueHome(state)));
