import { z } from 'zod';
import { ChoiceRisk } from './choices.ts';
import { Finding } from './finding.ts';
import { RepoName } from './watcher-control.ts';
import { FindingCounts } from './measures.ts';

// A run as the run journal names its folder: never a flag, a path or a space, as it goes to `cedarloom run show`.
const RunId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);

const CommitSha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

// A step of a run: its status, when it started and, once it ended, when.
const RunStep = z.object({
  step: z.string(),
  // Its kind in its flow, as `skill` or `script`.
  kind: z.string().optional(),
  status: z.string(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  // The agent, model and effort its worker ran on; none for a step that runs no agent.
  agent: z.string().optional(),
  model: z.string().optional(),
  effort: z.string().optional(),
  // The round of its flow's review loop it ran in; none for a step outside one.
  round: z.int().positive().optional(),
  // The parallel branches it ran in, each `<parallel step>:<branch>`; none for a step of the flow itself.
  branchPath: z.array(z.string()).optional(),
  // Why it was skipped or how it failed.
  reason: z.string().optional(),
});

/**
 * A gate of a run: an owner gate holds the merge of its pull request at one head until the owner approves or rejects it;
 * one on an older head stays open and no longer matches.
 */
const RunGate = z.object({
  kind: z.string(),
  status: z.enum(['open', 'resolved']),
  headSha: CommitSha,
  openedAt: z.iso.datetime(),
});

/**
 * `cedarloom run list --json`: the task and risk of each open run of the watcher's run journal, the step its agent runs,
 * null while none does (an owner gate's run never runs one), its gates by id, and each run it cannot read.
 */
export const RunList = z.object({
  runs: z.array(
    z.object({
      runId: RunId,
      repo: RepoName.nullable(),
      /** The outside tracker (`providers.issueMap`) whose issue the run is of; null for an issue of `repo` itself or none. */
      tracker: z.string().nullable(),
      issue: z.int().positive().nullable(),
      pr: z.int().positive().nullable(),
      template: z.string().nullable().optional(),
      risk: ChoiceRisk.nullable(),
      step: z.string().nullable(),
      status: z.string().optional(),
      /** How an ended run ended, null while it is open. */
      outcome: z.string().nullable().optional(),
      startedAt: z.iso.datetime().optional(),
      endedAt: z.iso.datetime().nullable().optional(),
      /** The flow trigger that started the run, null for one it did not start. */
      trigger: z.string().nullable().optional(),
      /** The run this one follows in a chain, null for none. */
      parentRunId: RunId.nullable().optional(),
      /** The flow chain the run is a link of, and the flows it still runs after this one. */
      chainOf: z.string().nullable().optional(),
      next: z.array(z.string()).optional(),
      /** The agent that works the run. */
      agent: z.string().nullable().optional(),
      /** The head commit of the run's pull request as the watcher last saw it. */
      headSha: CommitSha.nullable().optional(),
      /**
       * What an open run waits for: an open gate, its worker's unanswered question or the watcher's hold of its step's start,
       * with why; null for an ended run and while nothing holds it.
       */
      waiting: z
        .object({ kind: z.enum(['gate', 'question', 'hold']), reason: z.string() })
        .nullable()
        .optional(),
      steps: z.array(RunStep).optional(),
      gates: z.record(z.string(), RunGate),
      /** Why cedarloom takes no answer at the run's open gates, as after a worker without a sandbox; null where it does. */
      gateRefusal: z.string().nullable().optional(),
    }),
  ),
  unreadable: z.array(z.object({ runId: z.string() })),
});
export type RunList = z.infer<typeof RunList>;

/** The open runs, and a warning that names how many runs the journal could not read. */
export const RunListResult = RunList.omit({ unreadable: true }).extend({ findings: z.array(Finding) });
export type RunListResult = z.infer<typeof RunListResult>;

/** The owner's decision on the open owner gate of a pull request at the head the app showed: a full commit hash. */
export const GateDecision = z.strictObject({
  repo: RepoName,
  pr: z.int().positive(),
  head: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  decision: z.enum(['approve', 'reject']),
});
export type GateDecision = z.infer<typeof GateDecision>;

/** `cedarloom gate approve|reject <owner/repo#n> --json`: the gate it resolved, by pull request and head. */
export const GateDecided = z.object({
  task: z.string(),
  pr: z.int().positive(),
  head: z.string(),
  decision: z.enum(['approved', 'rejected']),
});
export type GateDecided = z.infer<typeof GateDecided>;

/**
 * `cedarloom run show <runId> --json`: when the run started, its steps in the order they started, its verdicts, each
 * current at its pull request's head, stale, or null where that head cannot be read, and the files it recorded.
 */
// Where a step's model override came from: a tracker label, or `cedarloom model set` from the CLI or the app.
const OverrideFrom = z.enum(['label', 'cli', 'app', 'trigger']);
// One step's models as a run's override set them: its candidates, their source, the login that added a label, and what asked.
const StepModels = z.object({
  candidates: z.array(z.object({ agent: z.string(), model: z.string(), effort: z.string().optional() })),
  from: OverrideFrom,
  by: z.string().optional(),
  asked: z.array(z.string()),
});
/** A run's model override per step role, and each override text it ignored with why; null where it ran on its class's models. */
const RunModels = z.object({
  build: StepModels.optional(),
  review: StepModels.optional(),
  verify: StepModels.optional(),
  ignored: z.array(z.object({ what: z.string(), why: z.string() })).optional(),
});

export const RunShow = z.object({
  state: z.object({
    runId: RunId,
    repo: RepoName.nullable(),
    outcome: z.string().nullable(),
    // Why it ended so, where the run says.
    reason: z.string().nullable(),
    startedAt: z.iso.datetime().nullable(),
    endedAt: z.iso.datetime().nullable(),
    trigger: z.string().nullable(),
    agent: z.string().nullable(),
    headSha: CommitSha.nullable(),
    /** The other issues the run builds with its own as one batch, and the most files its diff may change; null for a run of one issue. */
    batch: z
      .object({ issues: z.array(z.int().positive()), hardFiles: z.int().positive() })
      .nullable()
      .optional(),
    models: RunModels.nullable(),
    steps: z.array(RunStep),
    verdicts: z.array(
      z.object({
        step: z.string(),
        reviewer: z.string(),
        verdict: z.string(),
        treeSha: z.string().regex(/^[0-9a-f]{40,64}$/),
        current: z.boolean().nullable(),
        recordedAt: z.iso.datetime(),
        // What the session took and, where its verdict line says, what the reviewers raised; neither on a void verdict nor on
        // the verdict of a flow point step, which counts none.
        findings: FindingCounts.optional(),
        raised: FindingCounts.optional(),
        // The findings the counts count, at most 50 of them; only `run show` gives them.
        items: z
          .array(
            z.object({
              severity: z.string(),
              file: z.string(),
              line: z.int().positive().nullable(),
              text: z.string(),
              taken: z.boolean(),
            }),
          )
          .optional(),
      }),
    ),
    artifacts: z.array(
      z.object({
        id: RunId,
        name: z.string(),
        kind: z.string(),
        bytes: z.int().nonnegative(),
        step: z.string().optional(),
      }),
    ),
  }),
});
export type RunShow = z.infer<typeof RunShow>;

/** An artifact of a run, as `cedarloom run artifact <run> <id>` reads it: its id has a run id's form. */
export const ArtifactQuery = z.strictObject({ run: RunId, id: RunId });
export type ArtifactQuery = z.infer<typeof ArtifactQuery>;

// An issue or pull request number as a query string carries it.
const NumberText = z.string().regex(/^[1-9][0-9]{0,9}$/);

/** A task as the runs of its issue or pull request in its repository between its start and its end name it. */
export const TaskRunsQuery = z.strictObject({
  repo: RepoName,
  tracker: z.string().min(1).optional(),
  issue: NumberText.optional(),
  pr: NumberText.optional(),
  start: z.iso.datetime(),
  end: z.iso.datetime().optional(),
});
export type TaskRunsQuery = z.infer<typeof TaskRunsQuery>;

/** The runs of a task, in the order they started, and a warning that counts the runs the journal could not read. */
export const TaskRuns = z.object({ runs: z.array(RunShow.shape.state), findings: z.array(Finding) });
export type TaskRuns = z.infer<typeof TaskRuns>;

/** The kinds of the events of a task. */
const TASK_EVENT_KINDS = [
  'step',
  'push',
  'ci',
  'review',
  'refusal',
  'question',
  'answer',
  'approval',
  'merge',
] as const;

/**
 * `cedarloom task <owner/repo#n> --events --json`: what happened in the task, in time order; details older than `goneBefore`
 * may be deleted, and so may some of a finished task from `goneFrom`; `unread` counts the runs the journal could not read.
 */
export const TaskEvents = z.object({
  goneBefore: z.iso.datetime().nullable(),
  goneFrom: z.iso.datetime().nullable(),
  unread: z.number().int().nonnegative(),
  events: z.array(
    z.object({
      at: z.iso.datetime(),
      kind: z.enum(TASK_EVENT_KINDS),
      step: z.string().nullable(),
      by: z.string().nullable(),
      detail: z.string(),
      /** A step's cost, null where not known. */
      cost_usd: z.number().nullable().optional(),
    }),
  ),
});
export type TaskEvents = z.infer<typeof TaskEvents>;

/** The task of an issue or pull request. */
export const TaskEventsQuery = z.strictObject({ repo: RepoName, number: NumberText });
export type TaskEventsQuery = z.infer<typeof TaskEventsQuery>;

/**
 * `cedarloom run log <runId> --json`: a short line per message and tool call of a step's worker, ANSI-stripped and
 * secret-redacted, and the next byte offset; `streams` is false for a worker that keeps no output to read.
 */
export const RunLog = z.object({
  runId: RunId,
  step: z.string(),
  text: z.string(),
  next: z.int().nonnegative(),
  streams: z.boolean(),
});
export type RunLog = z.infer<typeof RunLog>;

/** Path parameters for `GET /api/live/runs/:runId/log`. */
export const RunLogParams = z.strictObject({ runId: RunId });
export type RunLogParams = z.infer<typeof RunLogParams>;
