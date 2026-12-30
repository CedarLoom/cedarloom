import {
  type CheckEdit,
  type CheckNew,
  type CheckPick,
  Checks,
  CheckTrial,
  CheckTrialEstimate,
  type CheckTry,
} from '@cedarloom/core';
import { type Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';
import { printed, whole } from './command-output.ts';

/** Every check with its switch and cost, from `cedarloom scorer list --json`. */
export const checks = (exec: Exec): Promise<Opened<Checks>> =>
  whole(exec, 'cedarloom', ['scorer', 'list', '--json'], Checks);

const tryArgs = ({ name, repo }: CheckTry) => [
  'scorer',
  'try',
  name,
  '--count',
  '10',
  '--json',
  ...(repo === undefined ? [] : ['--repo', repo]),
];

/** What a trial on ten finished tasks would grade and cost, without calling the judge. */
export const checkEstimate = (exec: Exec, pick: CheckTry): Promise<Opened<CheckTrialEstimate>> =>
  whole(exec, 'cedarloom', [...tryArgs(pick), '--dry-run'], CheckTrialEstimate);

/** Grades ten finished tasks by the check, which calls the judge and saves no score. */
export const checkTrial = (exec: Exec, pick: CheckTry): Promise<Opened<CheckTrial>> =>
  whole(exec, 'cedarloom', tryArgs(pick), CheckTrial);

/** Writes your check of one sentence. */
export const checkNew = (exec: Exec, { name, sentence, partly }: CheckNew): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['scorer', 'new', name, `--rubric=${sentence}`, ...(partly ? ['--partly'] : [])]);

export const checkCopy = (exec: Exec, { name }: CheckPick): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['scorer', 'copy', name]);

export const checkEdit = (exec: Exec, { name, rubric }: CheckEdit): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['scorer', 'edit', name, `--rubric=${rubric}`]);

export const checkReset = (exec: Exec, { name }: CheckPick): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['scorer', 'reset', name]);
