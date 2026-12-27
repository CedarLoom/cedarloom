import type { ScoreEstimate } from '@cedarloom/core';
import { Button, Group, List, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { dataOf, focused, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { readAgain } from './owner-score.tsx';
import { canConfirmScore, nextScoreStep, type ScoreStep } from './score-confirmation.ts';
import { tokensText } from './task-format.ts';
import { accepted, useRequest } from './request.ts';

const estimateKey = (task: string): readonly [string, string] => ['score-estimate', task];

/** Names the jobs of a task that cannot be scored, as their transcript cannot be read; nothing without one. */
export const Unreadable = ({ jobs = [] }: { jobs?: string[] | undefined }): ReactNode =>
  jobs.length > 0 && (
    <Text size="sm" c="dimmed">
      {text('ui.score.unreadable', { jobs: jobs.join(', ') })}
    </Text>
  );

// The estimate and confirmation controls: shows the estimated input tokens and due jobs, and runs nothing until confirmed.
const Confirmation = ({
  estimate,
  ready,
  busy,
  confirm,
  cancel,
}: {
  estimate: ScoreEstimate;
  ready: boolean;
  busy: boolean;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => {
  const question = useId();
  return (
    <Stack gap="xs" align="flex-start" role="group" aria-labelledby={question}>
      <Text id={question} tabIndex={-1} ref={focused}>
        {estimate.jobs.length === 0
          ? text('ui.score.empty', { task: estimate.task })
          : text('ui.score.estimate', { task: estimate.task, tokens: tokensText(estimate.tokens) })}
      </Text>
      {estimate.jobs.length > 0 && (
        <List>
          {estimate.jobs.map((one, index) => (
            <List.Item key={one.job ?? String(index)}>
              {text('ui.score.job', {
                job: one.job ?? text('ui.score.session'),
                scorers: one.scorers.join(', '),
                tokens: tokensText(one.tokens),
              })}
            </List.Item>
          ))}
        </List>
      )}
      <Unreadable jobs={estimate.unreadable} />
      <Group gap="xs">
        <Button loading={busy} disabled={!ready} onClick={confirm}>
          {text('ui.score.confirm')}
        </Button>
        <Button variant="default" disabled={busy} onClick={cancel}>
          {text('ui.score.cancel')}
        </Button>
      </Group>
    </Stack>
  );
};

// Loads a fresh estimate while mounted and drops it from the cache on close or unmount so reopening never uses a stale one.
const EstimatePanel = ({
  client,
  task,
  step,
  confirm,
  cancel,
}: {
  client: Api;
  task: string;
  step: ScoreStep;
  confirm: (estimate: ScoreEstimate | null) => void;
  cancel: () => void;
}): ReactNode => {
  const queries = useQueryClient();
  // An estimate to confirm never shows from the cache: each opening reads it anew.
  useEffect(() => () => queries.removeQueries({ queryKey: estimateKey(task), exact: true }), [queries, task]);
  const estimate = useAnswer(estimateKey(task), () =>
    client.GET('/api/score/estimate', { params: { query: { task } } }),
  );
  const data = dataOf(estimate.answered);
  return (
    <Shown {...estimate}>
      {(planned) => (
        <Confirmation
          estimate={planned}
          ready={canConfirmScore(step, data)}
          busy={step === 'running'}
          confirm={() => confirm(data)}
          cancel={cancel}
        />
      )}
    </Shown>
  );
};

// Runs `cedarloom score <task>` once confirmed, invalidating cached scores even if a partial run fails partway through.
const useScoreRunner = (
  client: Api,
  task: string,
  setStep: (update: (current: ScoreStep) => ScoreStep) => void,
  onSettled: () => void,
) => {
  const queries = useQueryClient();
  const scoring = useRequest(async () => accepted(await client.POST('/api/score', { body: { tasks: [task] } })).output);
  const run = async (step: ScoreStep, data: ScoreEstimate | null): Promise<void> => {
    const next = nextScoreStep(step, 'confirm', data);
    if (next !== 'running') return;
    setStep(() => next);
    await scoring.send();
    void readAgain(queries);
    setStep((current) => nextScoreStep(current, 'settled'));
    onSettled();
  };
  return { scoring, run };
};

/**
 * Score opens a confirmation that reads `cedarloom score <task> --dry-run --json` to show the due jobs and estimated
 * input tokens, and runs `cedarloom score <task>` only after the owner confirms; shows what the command printed or its
 * refusal.
 */
export const ScoreTask = ({ client, task }: { client: Api; task: string }): ReactNode => {
  const [step, setStep] = useState<ScoreStep>('closed');
  const [focusAnswer, setFocusAnswer] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { scoring, run } = useScoreRunner(client, task, setStep, () => setFocusAnswer(true));
  const open = step !== 'closed';
  const close = (returnFocus: boolean): void => {
    setFocusAnswer(false);
    setStep((current) => nextScoreStep(current, 'cancel'));
    if (returnFocus) trigger.current?.focus();
  };
  const toggle = (): void => {
    if (step === 'closed') {
      setFocusAnswer(false);
      setStep((current) => nextScoreStep(current, 'open'));
    } else {
      close(false);
    }
  };
  return (
    <Stack gap="xs" align="flex-start">
      <Button
        ref={trigger}
        size="compact-sm"
        variant="default"
        aria-expanded={open}
        disabled={step === 'running'}
        onClick={toggle}
      >
        {text('ui.score.open')}
      </Button>
      {open && (
        <EstimatePanel
          client={client}
          task={task}
          step={step}
          confirm={(data) => void run(step, data)}
          cancel={() => close(true)}
        />
      )}
      <SentAnswer shown={scoring.data} failed={scoring.error} focus={focusAnswer} />
    </Stack>
  );
};

/** The confirmation of Score as a dialog holds it, open at once; the answer takes its place, and Cancel calls `close`. */
export const ScoreTaskForm = ({ client, task, close }: { client: Api; task: string; close: () => void }): ReactNode => {
  const [step, setStep] = useState<ScoreStep>(nextScoreStep('closed', 'open'));
  const { scoring, run } = useScoreRunner(client, task, setStep, () => undefined);
  return (
    <Stack gap="xs">
      {step !== 'closed' && (
        <EstimatePanel
          client={client}
          task={task}
          step={step}
          confirm={(data) => void run(step, data)}
          cancel={close}
        />
      )}
      <SentAnswer shown={scoring.data} failed={scoring.error} focus={step === 'closed'} />
    </Stack>
  );
};
