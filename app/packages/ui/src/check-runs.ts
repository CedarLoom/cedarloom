import type { components } from './openapi.d.ts';

type Run = components['schemas']['PullView']['runs'][number];

const RUN_STATES = new Map([
  ['SUCCESS', 'success'],
  ['SKIPPED', 'skipped'],
  ['NEUTRAL', 'skipped'],
  ['CANCELLED', 'cancelled'],
]);

/** The state of one check, in the words of the checks' badge. */
export const runState = ({ state, conclusion }: Run): string =>
  state === 'pending' ? 'pending' : (RUN_STATES.get(conclusion ?? '') ?? 'failure');
