import type { components } from './openapi.d.ts';
import type { Start } from './starts.tsx';

type Schemas = components['schemas'];
type Overview = Schemas['WatcherOverview'];

/** The reads a project's work comes from, each null until it answers or where it failed. */
export interface WorkReads {
  overview: Overview | null;
  steps: Schemas['OwnerSteps'] | null;
  queue: Schemas['StartQueue'] | null;
}

/** A project's open work. */
export interface ProjectWork {
  /** What waits for the owner: the steps `cedarloom todo` lists, and the pull requests that wait without one. */
  steps: Schemas['OwnerSteps']['steps'];
  waiting: Overview['pullRequests'];
  running: Overview['inProgress'];
  queued: Start[];
  pulls: Overview['pullRequests'];
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The open work of `repo` in the reads that answered. */
export const workOf = (repo: string, reads: WorkReads): ProjectWork => {
  const pulls = (reads.overview?.pullRequests ?? []).filter((pull) => same(pull.repo, repo));
  const steps = (reads.steps?.steps ?? []).filter(({ target }) => same(target.split('#')[0] ?? '', repo));
  return {
    steps,
    waiting: pulls.filter(
      ({ number, needsOwner }) =>
        needsOwner !== null && !steps.some(({ target }) => same(target, `${repo}#${String(number)}`)),
    ),
    running: (reads.overview?.inProgress ?? []).filter((job) => same(job.repo, repo)),
    // A start without a hold already runs.
    queued: (reads.queue?.starts ?? []).filter((start) => same(start.repo, repo) && start.held !== null),
    pulls,
  };
};

/** The one state a project shows. */
export type ProjectState =
  | { state: 'needs'; count: number; questions: boolean }
  | { state: 'failing' }
  | { state: 'working'; count: number }
  | { state: 'waiting'; count: number; reason: string }
  | { state: 'idle' };

/** The first that holds of a project: it needs the owner, its main branch fails, it works on tickets, tickets wait, nothing to do. */
export const stateOf = (
  { steps, waiting, running, queued }: ProjectWork,
  checks: Schemas['ProjectStates']['projects'][number]['checks'] | undefined,
): ProjectState => {
  const count = steps.length + waiting.length;
  if (count > 0)
    return {
      state: 'needs',
      count,
      questions: waiting.length === 0 && steps.every((step) => step.question !== undefined),
    };
  if (checks === 'FAILURE' || checks === 'ERROR') return { state: 'failing' };
  // A set-aside job holds no worker slot, as Home counts them.
  const working = running.filter(({ status }) => status !== 'waited out');
  if (working.length > 0) return { state: 'working', count: working.length };
  const [first] = queued;
  if (first !== undefined) return { state: 'waiting', count: queued.length, reason: first.held ?? '' };
  const [aside] = running;
  return aside === undefined ? { state: 'idle' } : { state: 'waiting', count: running.length, reason: aside.status };
};
