import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { Finding } from './finding.ts';

// The JSON of the cedarloom command as its README documents it; z.object drops keys a newer command adds.

/** `cedarloom config compare`: each host's config against CedarLoom's suggestions, with the fix of each row that differs. */
export const ConfigCompare = z.object({
  rows: z.array(
    z.object({
      host: z.string(),
      key: z.string(),
      suggested: JsonValue.optional(),
      actual: JsonValue.optional(),
      state: z.enum(['match', 'differs', 'missing']),
      fix: z.string().optional(),
    }),
  ),
});
export type ConfigCompare = z.infer<typeof ConfigCompare>;

/** `cedarloom todo --json`: the steps only the owner can take, each with its command (an argv) or its page. */
export const OwnerSteps = z.object({
  steps: z.array(
    z.union([
      z.object({ kind: z.string(), target: z.string(), reason: z.string(), command: z.array(z.string()).min(1) }),
      z.object({ kind: z.string(), target: z.string(), reason: z.string(), page: z.url({ protocol: /^https?$/ }) }),
    ]),
  ),
});
export type OwnerSteps = z.infer<typeof OwnerSteps>;
/** The steps, and a warning when todo could not read every repository or check. */
export const OwnerStepsResult = OwnerSteps.extend({ findings: z.array(Finding) });

/** A GitHub user or organization; never starting with "-", so no command takes it for a flag. */
export const Owner = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/);
/** A GitHub repository as owner/repo, its owner an Owner. */
export const RepoName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/);

/** The watcher's status, its last log lines and `cedarloom list` as the command prints them. */
export const WatcherShortcuts = z.strictObject({ status: z.string(), logs: z.string(), list: z.string() });
export type WatcherShortcuts = z.infer<typeof WatcherShortcuts>;

/** The open pull requests labeled needs-owner. */
export const NeedsOwner = z.strictObject({
  pullRequests: z.array(
    z.strictObject({
      repo: RepoName,
      number: z.number().int(),
      title: z.string(),
      url: z.url({ protocol: /^https$/ }),
    }),
  ),
});
export type NeedsOwner = z.infer<typeof NeedsOwner>;

/** The repositories the machine config names, which `cedarloom pause` and `resume` act on. */
export const WatchedRepos = z.strictObject({ repos: z.array(RepoName) });
export type WatchedRepos = z.infer<typeof WatchedRepos>;

/** What a watcher command printed. */
export const CommandOutput = z.strictObject({ output: z.string() });
export type CommandOutput = z.infer<typeof CommandOutput>;

/** A start of the watcher's start order: held with its reason, or null when it started. */
const Start = z.object({
  class: z.string(),
  source: z.string(),
  repo: z.string(),
  number: z.int().nullable(),
  title: z.string(),
  priority: z.string(),
  held: z.string().nullable(),
});

// An open or merged pull request of the owner's; its page is an https address, so the UI may link it.
const PullRequest = { repo: z.string(), number: z.int(), title: z.string(), url: z.url({ protocol: /^https$/ }) };

/** `cedarloom overview --json`: the watcher's health, its work in progress, the owner's pull requests, held and next starts. */
export const WatcherOverview = z.object({
  since: z.string(),
  health: z.object({
    running: z.boolean(),
    pid: z.int().nullable(),
    polled: z.string().nullable(),
    ended: z.string().nullable(),
    runtime: z.string(),
    maxWorkers: z.union([z.int(), z.string()]),
  }),
  inProgress: z.array(
    z.object({
      kind: z.string(),
      repo: z.string(),
      numbers: z.array(z.int()),
      titles: z.array(z.string()),
      schedule: z.string().optional(),
      alerts: z.array(z.string()).optional(),
      runtime: z.string(),
      started: z.string(),
      status: z.string(),
      job: z.string(),
    }),
  ),
  pullRequests: z.array(
    z.object({
      ...PullRequest,
      checks: z.string(),
      mergeState: z.string(),
      watcher: z.string().nullable(),
      needsOwner: z.string().nullable(),
    }),
  ),
  merged: z.array(z.object({ ...PullRequest, mergedAt: z.string() })),
  held: z.array(z.object({ at: z.string(), time: z.string(), reason: z.string() })),
  next: z.array(Start),
});
export type WatcherOverview = z.infer<typeof WatcherOverview>;
/** The overview, and a warning when it could not read GitHub. */
export const WatcherOverviewResult = WatcherOverview.extend({ findings: z.array(Finding) });

/** `cedarloom queue --json`: the last poll's start order, then the local queue's entries it did not reach. */
export const StartQueue = z.object({ starts: z.array(Start), unreached: z.array(z.string()) });
export type StartQueue = z.infer<typeof StartQueue>;
/** The start queue, and a warning when the command stopped after one. */
export const StartQueueResult = StartQueue.extend({ findings: z.array(Finding) });

/** `cedarloom doctor --json`: each check of the machine's CedarLoom setup. */
export const SetupChecks = z.object({
  checks: z.array(z.object({ id: z.string(), status: z.string(), text: z.string() })),
});
export type SetupChecks = z.infer<typeof SetupChecks>;

/** An issue as the queue names it, owner/repo#number; it starts with no dash, so no command takes it for a flag. */
const QueuedIssue = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}#[1-9][0-9]{0,9}$/);

/** Moves an entry of the local queue to its top or its bottom. */
export const QueueMove = z.strictObject({ issue: QueuedIssue, to: z.enum(['top', 'bottom']) });
export type QueueMove = z.infer<typeof QueueMove>;
