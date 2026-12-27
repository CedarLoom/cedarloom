import { Code, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { runState } from './check-runs.ts';
import { gateTask, type OpenGate } from './inbox-gates.tsx';
import { type Answered, dataOf, FailedAnswer, Pending, type Renewed, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { ChecksBadge } from './pull-badges.tsx';
import { costText } from './task-format.ts';

type Pull = components['schemas']['PullView'];

const REFRESH_MS = 60_000;

/** The pull request a gate holds, read live; with `follows`, again each minute, as to see its merge. */
export const useGatePull = (client: Api, gate: OpenGate, follows = false): Renewed<Pull> => {
  const ref = gateTask(gate);
  return useAnswer(
    ['pull', ref],
    () => client.GET('/api/pulls/view', { params: { query: { ref } } }),
    follows ? REFRESH_MS : undefined,
  );
};

/** Whether a read pull request is merged. */
export const isMerged = (answered: Answered<Pull>): boolean => dataOf(answered)?.status === 'merged';

/** One line of what an approval or a merge rests on. */
export const Fact = ({ name, children }: { name: string; children: ReactNode }): ReactNode => (
  <div>
    <dt>{text('ui.inbox.fact', { fact: name })}</dt>
    <dd>{children}</dd>
  </div>
);

// The checks as one state, the skipped ones left out; null without any.
export const checksOf = (runs: Pull['runs']): { state: string; passed: number; total: number } | null => {
  const states = runs.map(runState).filter((state) => state !== 'skipped');
  if (states.length === 0) return null;
  const passed = states.filter((state) => state === 'success').length;
  const pending = states.includes('pending') ? 'pending' : 'success';
  const failed = states.some((state) => state === 'failure' || state === 'cancelled');
  return { state: failed ? 'failure' : pending, passed, total: states.length };
};

// The proof the pull request itself gives; a line without data is left out, as are the checks of another commit.
const Read = ({ pull, gate }: { pull: Pull; gate: OpenGate }): ReactNode => {
  const checks = pull.head === gate.head ? checksOf(pull.runs) : null;
  const last = pull.reviews.at(-1);
  const cost = pull.task?.cost_usd ?? null;
  return (
    <>
      {pull.head !== gate.head && (
        <Text size="sm" role="note">
          {text('ui.inbox.newer-commit', { head: pull.head.slice(0, 7) })}
        </Text>
      )}
      <dl className="inbox-facts">
        {checks !== null && (
          <Fact name="checks">
            <ChecksBadge checks={checks.state} />{' '}
            {text('ui.inbox.checks', { passed: checks.passed, total: checks.total })}
          </Fact>
        )}
        {last !== undefined && (
          <Fact name="review">
            {text('ui.inbox.review', {
              rounds: pull.reviews.length,
              findings: text('ui.pull.findings', last.findings),
            })}
          </Fact>
        )}
        {cost !== null && <Fact name="cost">{costText(cost)}</Fact>}
      </dl>
    </>
  );
};

/** What an approval rests on: the risk and the commit the gate holds, then the checks, the review and the cost as they are read. */
export const ApprovalProof = ({ client, gate }: { client: Api; gate: OpenGate }): ReactNode => {
  const { answered, again } = useGatePull(client, gate);
  const pull = dataOf(answered);
  return (
    <>
      <dl className="inbox-facts">
        {gate.risk !== null && <Fact name="risk">{text('ui.choices.risk', { risk: gate.risk })}</Fact>}
        <Fact name="commit">
          <Code>{gate.head.slice(0, 7)}</Code>
        </Fact>
      </dl>
      {answered === null && <Pending reads="pulls" />}
      <FailedAnswer answered={answered} again={again} />
      {pull !== null && <Read pull={pull} gate={gate} />}
    </>
  );
};
