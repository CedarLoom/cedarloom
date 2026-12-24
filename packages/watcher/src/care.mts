// The shipped trigger of the care of open pull requests: whether its workers may start.
import { inActiveHours, inMode, triggerState } from '@cedarloom/config/triggers';
import type { Config } from './common.mts';

export const CARE_TRIGGER = 'pull-requests';
// Why its workers start on no pull request now, and whose step that is.
export type CareHeld = { why: string; hold: 'owner' | 'start' };
// What CARE_TRIGGER holds of the care of the repository's pull requests: its workers, never a rerun, a merge in code or a merge.
export function careHeldOf(cfg: Pick<Config, 'flow' | 'sources' | 'workMode'>): CareHeld | null {
  const { on, onLayer, mode } = triggerState(cfg, CARE_TRIGGER);
  if (mode) return { why: inMode(mode), hold: 'start' };
  if (!on) return { why: `the trigger ${CARE_TRIGGER} is off (${onLayer})`, hold: 'owner' };
  const spec = cfg.flow.triggers[CARE_TRIGGER]!;
  return inActiveHours(spec, new Date()) ? null : { why: `outside activeHours ${spec.activeHours} of the trigger ${CARE_TRIGGER}`, hold: 'start' };
}
