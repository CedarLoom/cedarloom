import { botsPlan, inbox, runsState } from '@cedarloom/use-cases';
import type { Io } from './io.ts';
import { columns, type Outcome } from './output.ts';

/** cedarloom bots plan: the Orca bots the project plans, with their models and whether Orca has them. */
export const botsPlanRun = (io: Io, pluginRoot: string | null): Outcome => {
  const { result, findings, refusals } = botsPlan({ ...io, pluginRoot, node: process.execPath });
  const rows = (result?.bots ?? []).map(({ name, role, model, effort, present }) => [
    name,
    role,
    model,
    effort,
    present ? 'present' : 'absent',
  ]);
  return { result, findings, refusals, text: columns(rows) };
};

/** cedarloom inbox: the open owner questions of the repositories. */
export const inboxRun = (io: Io, repositories: readonly string[]): Outcome => {
  const { result, findings, refusals } = inbox({ ...io, repositories });
  const rows = (result?.entries ?? []).map(({ repository, number, title }) => [`${repository}#${number}`, title]);
  return { result, findings, refusals, text: columns(rows) };
};

/** cedarloom runs state: per project, its ready issues, open pull requests and default branch. */
export const runsStateRun = (io: Io, repositories: readonly string[]): Outcome => {
  const { result, findings, refusals } = runsState({ ...io, repositories });
  const rows = (result?.projects ?? []).flatMap(
    ({ repository, defaultBranch, defaultBranchRed, ready, pullRequests }) =>
      [[repository, defaultBranch, defaultBranchRed ? 'red' : 'green']].concat(
        ready.map(({ number, priority, title }) => [`${repository}#${number}`, 'ready', priority ?? '', title]),
        pullRequests.map(({ number, checks, review, title }) => [`${repository}#${number}`, checks, review, title]),
      ),
  );
  return { result, findings, refusals, text: columns(rows) };
};
