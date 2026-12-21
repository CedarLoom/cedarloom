import {
  type DismissType,
  Improvements,
  ProposalDismissed,
  ProposalRestored,
  ProposalFiled,
  type ProposalId,
  ProposalList,
  type MeasureWindow,
  RubricScores,
  ScoreEstimate,
  type ScoreTask,
} from '@cedarloom/core';
import { type Exec } from './command-runner.ts';
import type { Opened } from './store.ts';
import { printed, whole } from './command-output.ts';
import { type RepoScope, scopeFlags } from './reports.ts';

/** Each rubric scorer's graded and passed runs per UTC day of the window for the scope, its run tokens and the failed runs, from `cedarloom scores --json`. */
export const rubricScores = (exec: Exec, since: MeasureWindow, scope: RepoScope): Promise<Opened<RubricScores>> =>
  whole(exec, 'cedarloom', ['scores', '--json', '--since', since, ...scopeFlags(scope)], RubricScores);

/** What `cedarloom score <owner/repo#n>` would grade and its estimated input tokens, without calling the judge. */
export const scoreEstimate = (exec: Exec, { task }: ScoreTask): Promise<Opened<ScoreEstimate>> =>
  whole(exec, 'cedarloom', ['score', task, '--dry-run', '--json'], ScoreEstimate);

/** Grades one task's due jobs with `cedarloom score <owner/repo#n>`, which calls the judge and spends usage. */
export const scoreTask = (exec: Exec, { task }: ScoreTask): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['score', task]);

/** The kaizen skill's ranked causes of the window with their issues and the issues by state, from `cedarloom improvements --json`. */
export const improvements = (exec: Exec, since: MeasureWindow): Promise<Opened<Improvements>> =>
  whole(exec, 'cedarloom', ['improvements', '--json', '--since', since], Improvements);

/** The watcher's local proposals, open, filed and dismissed, from `cedarloom proposals list --status all --json`. */
export const proposalList = (exec: Exec): Promise<Opened<ProposalList>> =>
  whole(exec, 'cedarloom', ['proposals', 'list', '--status', 'all', '--json'], ProposalList);

/** Files an open proposal as an issue in its repository with `cedarloom proposals file`, and answers that issue. */
export const proposalFile = (exec: Exec, id: ProposalId): Promise<Opened<ProposalFiled>> =>
  whole(exec, 'cedarloom', ['proposals', 'file', id, '--json'], ProposalFiled);

/**
 * Dismisses an open proposal with `cedarloom proposals dismiss`: as wontfix it is not proposed again, as fixed or wrong a later
 * proposal of the same problem opens again.
 */
export const proposalDismiss = (exec: Exec, id: ProposalId, type: DismissType): Promise<Opened<ProposalDismissed>> =>
  whole(exec, 'cedarloom', ['proposals', 'dismiss', id, '--type', type, '--json'], ProposalDismissed);

/** Opens a dismissed proposal again with `cedarloom proposals restore`. */
export const proposalRestore = (exec: Exec, id: ProposalId): Promise<Opened<ProposalRestored>> =>
  whole(exec, 'cedarloom', ['proposals', 'restore', id, '--json'], ProposalRestored);
