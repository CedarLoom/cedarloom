import {
  CausesPlan,
  type DismissType,
  Improvements,
  type JudgeWrong,
  KaizenAutoState,
  type OwnerScore,
  ProposalDismissed,
  ProposalRestored,
  ProposalFiled,
  type ProposalId,
  ProposalList,
  type MeasureWindow,
  RubricScores,
  ScoreEstimate,
  type ScoreTask,
  type ScoreTasks,
  ScoreUnscored,
} from '@cedarloom/core';
import { type Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { printed, type RepoScope, scopeFlags, whole } from './command-output.ts';

/** Each rubric scorer's graded and passed runs per UTC day of the window for the scope, its run tokens and the failed runs, from `cedarloom scores --json`. */
export const rubricScores = (exec: Exec, since: MeasureWindow, scope: RepoScope): Promise<Opened<RubricScores>> =>
  whole(exec, 'cedarloom', ['scores', '--json', '--since', since, ...scopeFlags(scope)], RubricScores);

/** What `cedarloom score <owner/repo#n>` would grade and its estimated input tokens, without calling the judge. */
export const scoreEstimate = (exec: Exec, { task }: ScoreTask): Promise<Opened<ScoreEstimate>> =>
  whole(exec, 'cedarloom', ['score', task, '--dry-run', '--json'], ScoreEstimate);

/** What `cedarloom score --unscored --dry-run` would grade: each finished task without a score row, without calling the judge. */
export const scoreUnscored = (exec: Exec): Promise<Opened<ScoreUnscored>> =>
  whole(exec, 'cedarloom', ['score', '--unscored', '--dry-run', '--json'], ScoreUnscored);

/** Grades the due jobs of the tasks with `cedarloom score <owner/repo#n>...`, which calls the judge and spends usage. */
export const scoreTasks = (exec: Exec, { tasks }: ScoreTasks): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['score', ...tasks]);

/** Keeps the owner's own score of a finished task with `cedarloom score <owner/repo#n> --mine`, which calls no judge. */
export const ownerScore = (exec: Exec, { task, verdict, reasons, note }: OwnerScore): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', [
    'score',
    task,
    '--mine',
    verdict,
    ...reasons.flatMap((reason) => ['--reason', reason]),
    ...(note === '' ? [] : ['--note', note]),
  ]);

/** Keeps the owner's verdict that a judge got a check wrong with `cedarloom score --wrong <scorer> --job <job>`. */
export const judgeWrong = (exec: Exec, { job, scorer }: JudgeWrong): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['score', '--wrong', scorer, '--job', job]);

/** The kaizen skill's ranked causes of the window with their issues and the issues by state, from `cedarloom improvements --json`. */
export const improvements = (exec: Exec, since: MeasureWindow): Promise<Opened<Improvements>> =>
  whole(exec, 'cedarloom', ['improvements', '--json', '--since', since], Improvements);

/** Each project with failures of the window and what finding their causes would take, from `cedarloom kaizen improve find --dry-run`, without calling a model. */
export const causesPlan = (exec: Exec, since: MeasureWindow): Promise<Opened<CausesPlan>> =>
  whole(exec, 'cedarloom', ['kaizen', 'improve', 'find', '--dry-run', '--since', since], CausesPlan);

/** What Kaizen does by itself and, while it is off, what waits, from `cedarloom kaizen auto`, without calling a model. */
export const kaizenAuto = (exec: Exec): Promise<Opened<KaizenAutoState>> =>
  whole(exec, 'cedarloom', ['kaizen', 'auto'], KaizenAutoState);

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
