// The owner steps whose notice is not sent yet (common.mts ownerStep queues them).
import type { Notice } from '@cedarloom/contracts/notify';
import { log, message, NOTICES, readJson, writeJson } from './common.mts';

// notices.json: each owner step's time and, until it is sent, its notice, so a stop before then loses none.
export type Noticed = Record<string, string | { at: string; notice: Notice }>;
// The owner steps this process sent: one whose mark could not be written is not sent again at each poll.
const sentSteps = new Set<string>();
// The owner steps of notices.json not sent yet, also those a watcher before this one left, by their id.
export function unsentSteps(): [string, Notice][] {
  try {
    return Object.entries(readJson<Noticed>(NOTICES, {})).flatMap(([id, step]): [string, Notice][] => (typeof step === 'string' || sentSteps.has(id) ? [] : [[id, step.notice]]));
  } catch (e) { log(`notices.json not read, no owner step noticed: ${message(e)}`, 'error'); return []; }
}
// Marks owner step id sent: notices.json keeps its time alone.
export function stepSent(id: string) {
  sentSteps.add(id);
  try {
    const all = readJson<Noticed>(NOTICES, {}), step = all[id];
    if (step !== undefined && typeof step !== 'string') writeJson(NOTICES, { ...all, [id]: step.at });
  } catch (e) { log(`notices.json not written, ${id} noticed again after a restart: ${message(e)}`, 'error'); }
}
