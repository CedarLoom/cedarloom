import { TRIGGER_EVENTS } from "../core/trigger-events.mjs";
import { openFlowRuns } from "./flow-runner.mjs";
import { sameRepo } from "../shared/repository.mjs";
const HOLD_HOURS = 24;
const background = (spec) => TRIGGER_EVENTS[spec.trigger].capability === "clock" || spec.trigger === "merges";
function backgroundRun(repo, cfg, now, runs) {
  const names = new Set(Object.entries(cfg.flow.triggers).filter(([, t]) => background(t)).map(([n]) => n));
  const open = openFlowRuns(runs).find((r) => sameRepo(r.repo, repo) && r.trigger !== null && names.has(r.trigger) && Math.abs(now.getTime() - Date.parse(r.startedAt ?? "")) < HOLD_HOURS * 36e5);
  return open ? `the run ${open.runId} of trigger ${open.trigger ?? ""} is still open` : null;
}
export {
  background,
  backgroundRun
};
