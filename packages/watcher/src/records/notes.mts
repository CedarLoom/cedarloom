// The notes a person left the next worker of a task: the text of `cedarloom tell` and the summary of `cedarloom handback`, which each
// take run's journal records with the release (claim.released).
import { readJournal } from '@cedarloom/flow/journal';
import { quote } from '@cedarloom/shared/question';
import { type Job, log, message, type Poll } from '../common.mts';
import { claimRun } from '../run-journal.mts';

// A job's notes no worker's brief holds yet, oldest first, with the claim generation up to which they were read (Job.noted).
export type Notes = { job: Job; generation: number; texts: string[] };

// The notes of jobs, by the take runs the poll read. A run journal that cannot be read is logged, and its notes wait for the next worker.
export const notesOf = ({ takes }: Pick<Poll, 'takes'>, jobs: Job[]): Notes[] => jobs.flatMap((job) => {
  const run = takes.runs.find((r) => r.runId === claimRun(job.job)), noted = job.noted ?? 0;
  if (!run || run.claim.active || run.claim.generation <= noted) return [];
  try {
    const texts = readJournal(run.runId).events.flatMap((e) => (e.event === 'claim.released' && e.generation > noted && e.generation <= run.claim.generation && e.summary?.trim() ? [e.summary.trim()] : []));
    return texts.length ? [{ job, generation: run.claim.generation, texts }] : [];
  } catch (e) {
    log(`runs/${run.runId}: not read, its note waits for the next worker: ${message(e)}`, 'warn');
    return [];
  }
});
// The section of a brief that holds them, quoted, so no line of a note reads as a part of the brief.
export const noteSection = (notes: Notes[]) => `## Note from the user\n\nThe user of this machine wrote this for you after the earlier worker on this task stopped. Follow it as you follow the task; where the two differ, the note holds. The rules and limits of this brief stay as they are.\n\n${notes.flatMap((n) => n.texts).map(quote).join('\n\n')}`;
// Marks them as held by a worker's brief.
export const markNoted = (notes: Notes[]) => { for (const { job, generation } of notes) job.noted = generation; };
