// The stand-in of a worker whose session provider still starts it (startWorker).
import type { Agent } from '@cedarloom/hosts/registry';
import { reserved } from '../capacity.mts';
import { DIR, type Job, live, type Poll } from '../common.mts';

// Runs start with standIn among the poll's jobs, where it holds its slot, agent and memory from begun on, so a start beside it sees it as
// running. It goes once start ends, and its slot stays for the worker, unless start failed.
export async function standingIn<T>(poll: Poll, standIn: Job & { agent: Agent }, begun: number, start: () => Promise<T>): Promise<T> {
  const slot = live(standIn), took = !poll.running.has(slot);
  poll.jobs.push(standIn);
  poll.running.add(slot);
  poll.started[standIn.agent] = (poll.started[standIn.agent] ?? 0) + 1;
  reserved(DIR, begun, standIn.job);
  let failed = true;
  try {
    const out = await start();
    failed = false;
    return out;
  } finally {
    poll.jobs.splice(poll.jobs.indexOf(standIn), 1);
    poll.started[standIn.agent]! -= 1;
    if (failed && took) poll.running.delete(slot);
  }
}
