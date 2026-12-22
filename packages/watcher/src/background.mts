// Background work: a schedule or merges trigger's run (trigger-runner.mts) and the weekly analysis (runs.mts), which wait for the
// repository's ready issues and run one at a time there.
import type { RunState } from '@cedarloom/flow/journal';
import { TRIGGER_EVENTS } from '@cedarloom/contracts/trigger-events';
import type { TriggerSpec } from '@cedarloom/config/triggers';
import type { Config } from './common.mts';
import { openFlowRuns } from './flow-runner.mts';
import { sameRepo } from '@cedarloom/shared/repository';

// The hours a schedule or merges trigger's open run holds background work: one open longer, waiting on a gate nobody can name, holds
// it no more.
const HOLD_HOURS = 24;
// A schedule or merges trigger: background work.
export const background = (spec: TriggerSpec) => TRIGGER_EVENTS[spec.trigger].capability === 'clock' || spec.trigger === 'merges';
// Why background work of repo starts nothing now, or null: a background trigger's run of repo started in the last HOLD_HOURS is open.
export function backgroundRun(repo: string, cfg: Config, now: Date, runs: RunState[]): string | null {
  const names = new Set(Object.entries(cfg.flow.triggers).filter(([, t]) => background(t)).map(([n]) => n));
  const open = openFlowRuns(runs).find((r) => sameRepo(r.repo, repo) && r.trigger !== null && names.has(r.trigger) && Math.abs(now.getTime() - Date.parse(r.startedAt ?? '')) < HOLD_HOURS * 3_600_000);
  return open ? `the run ${open.runId} of trigger ${open.trigger ?? ''} is still open` : null;
}
