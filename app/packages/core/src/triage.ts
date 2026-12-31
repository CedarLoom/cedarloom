import { z } from 'zod';
import { Refusal } from './finding.ts';
import { RunList } from './runs.ts';
import { RepoName } from './watcher-control.ts';

/**
 * A ticket as the last triage left it: the labels it set, why the risk class and why the priority, what its text leaves
 * open where it is too thin to build from, and why it got no triage. Its repository can be an outside tracker.
 */
const TriagedTicket = z.object({
  repo: z.string(),
  number: z.int().positive(),
  title: z.string(),
  url: z.url({ protocol: /^https?$/ }),
  labels: z.array(z.string()),
  reason: z.string().nullable(),
  value: z.string().nullable(),
  missing: z.array(z.string()),
  problem: z.string().nullable(),
});

/** `cedarloom triage <owner/repo> --last --json`: when it ran, its flow run (null by hand) and its tickets; null where none ran. */
export const LastTriage = z
  .object({
    repo: RepoName,
    at: z.iso.datetime(),
    run: RunList.shape.runs.element.shape.runId.nullable(),
    tickets: z.array(TriagedTicket),
  })
  .nullable();
export type LastTriage = z.infer<typeof LastTriage>;

/** The repository whose last triage to read. */
export const TriageQuery = z.strictObject({ repo: RepoName });
export type TriageQuery = z.infer<typeof TriageQuery>;

/** A repository's last triage, null where none ran. */
export const TriageRead = z.strictObject({ last: LastTriage });
export type TriageRead = z.infer<typeof TriageRead>;

/** The repository's latest triage run the app started: whether it still goes, and why it failed. */
export const TriageRunState = z.strictObject({ running: z.boolean(), refusal: Refusal.optional() });
export type TriageRunState = z.infer<typeof TriageRunState>;
