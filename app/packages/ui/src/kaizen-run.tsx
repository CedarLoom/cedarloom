import { Button, Group, List, Stack, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { SidePane } from './frame.tsx';
import { type Answer, focused, refusalText } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';

type RunState = components['schemas']['KaizenRunState'];
type Line = RunState['lines'][number];
type Kind = 'score' | 'causes';

// How often a page reads a run that still goes.
const READ_MS = 1000;

/**
 * The app's latest paid run of a kind, read every second while it goes, so a page opened again shows it; `start` sends the request
 * that starts one and `stop` stops it. The reads under the keys of `refresh`, a constant, are read again once it ends.
 */
const useKaizenRun = (client: Api, kind: Kind, refresh: readonly string[]) => {
  const queries = useQueryClient();
  const queryKey = ['kaizen-run', kind];
  const path = { params: { path: { kind } } };
  const state = useQuery({
    queryKey,
    queryFn: async () => accepted(await client.GET('/api/kaizen-runs/{kind}', path)),
    refetchInterval: ({ state: { data } }) => (data?.running === true ? READ_MS : false),
  }).data;
  const request = useRequest(async (send: () => Promise<Answer<RunState>>) => {
    try {
      const answer = accepted(await send());
      // A read that started before the request answered the run as it was before it.
      await queries.cancelQueries({ queryKey });
      queries.setQueryData(queryKey, answer);
    } finally {
      // A start refused as another page's run goes shows that run.
      void queries.invalidateQueries({ queryKey });
    }
  });
  const running = state?.running === true;
  const went = useRef(false);
  useEffect(() => {
    if (went.current && !running) for (const key of refresh) void queries.invalidateQueries({ queryKey: [key] });
    went.current = running;
  }, [queries, refresh, running]);
  return {
    state,
    running,
    sending: request.sending,
    refused: request.error,
    start: request.send,
    stop: () => request.send(() => client.POST('/api/kaizen-runs/{kind}/stop', path)),
  };
};

// Why checks of a task got no grade, or what a search for causes left out.
const notesOf = (line: Line): readonly string[] => {
  if ('problems' in line) return line.problems;
  return 'notes' in line ? line.notes : [];
};

const lineText = (line: Line, of: readonly string[]): string => {
  if ('step' in line) {
    return text('ui.kaizen.step', {
      step: line.step,
      repo: of[0] ?? '',
      failures: 'failures' in line ? line.failures : 0,
      causes: 'causes' in line ? line.causes : 0,
      proposals: 'proposals' in line ? line.proposals : 0,
    });
  }
  if ('error' in line) return `${line.task}: ${line.error}`;
  const passed = line.rows.filter((row) => row.passed).length;
  return `${line.task}: ${text('ui.kaizen.scored', { graded: line.rows.length, passed })}`;
};

// A run so far: how many of its tasks are done, each with its result, or its steps; then why it ended early.
const RunLines = ({ kind, state }: { kind: Kind; state: RunState }): ReactNode => {
  const { of, lines, refusal } = state;
  const stopped = refusal?.code === 'command.stopped';
  return (
    <Stack gap="xs">
      <div role="status">
        {kind === 'score' && (
          <Text size="sm">{text('ui.kaizen.progress', { done: lines.length, total: of.length })}</Text>
        )}
        {stopped && <Text size="sm">{text('ui.kaizen.stopped', { kind })}</Text>}
      </div>
      {lines.length > 0 && (
        <List size="sm">
          {lines.map((line, index) => (
            <List.Item key={index}>
              {lineText(line, of)}
              {notesOf(line).map((note) => (
                <Text key={note} size="xs" c="dimmed">
                  {note}
                </Text>
              ))}
            </List.Item>
          ))}
        </List>
      )}
      {refusal !== undefined && !stopped && <SentAnswer failed={refusalText(refusal)} />}
    </Stack>
  );
};

export type Step = 'closed' | 'asking' | 'started' | 'cancelled';

// The button that opens the question, and the question, which says what the run costs, in a side pane.
export const Ask = ({
  label,
  question,
  disabled,
  sending,
  step,
  setStep,
  confirm,
}: {
  label: string;
  question: string;
  disabled: boolean;
  sending: boolean;
  step: Step;
  setStep: (step: Step) => void;
  confirm: () => void;
}): ReactNode => (
  <>
    <Button
      size="sm"
      disabled={disabled}
      ref={step === 'cancelled' ? focused : undefined}
      onClick={() => setStep('asking')}
    >
      {label}
    </Button>
    {step === 'asking' && (
      <SidePane
        title={label}
        onClose={() => setStep('cancelled')}
        foot={
          <Group gap="xs">
            <Button size="xs" loading={sending} disabled={disabled} onClick={confirm}>
              {text('ui.kaizen.confirm')}
            </Button>
            <Button size="xs" variant="default" disabled={sending} onClick={() => setStep('cancelled')}>
              {text('ui.feature.cancel')}
            </Button>
          </Group>
        }
      >
        <Text size="sm" tabIndex={-1} ref={focused}>
          {question}
        </Text>
      </SidePane>
    )}
  </>
);

/** What a card asks before its run: the button, the question with the estimated tokens, and the request that starts it. */
export interface Asked {
  label: string;
  question: string;
  disabled: boolean;
  start: () => Promise<Answer<RunState>>;
  /** Runs as the question opens, to keep what it names. */
  onAsk?: () => void;
}

/**
 * A paid run of a card: `children`, given the button that starts it once its question is confirmed, shows while none goes, and Stop
 * takes its place while one does, over the run's results as they come, whatever the card itself still reads.
 */
export const PaidRun = ({
  client,
  kind,
  refresh,
  children,
}: {
  client: Api;
  kind: Kind;
  refresh: readonly string[];
  children: (ask: (asked: Asked) => ReactNode) => ReactNode;
}): ReactNode => {
  const run = useKaizenRun(client, kind, refresh);
  const [step, setStep] = useState<Step>('closed');
  const ask = ({ start, onAsk, ...asked }: Asked): ReactNode => (
    <Ask
      {...asked}
      sending={run.sending}
      step={step}
      setStep={(next) => {
        if (next === 'asking') onAsk?.();
        setStep(next);
      }}
      confirm={() => void run.start(start).then((started) => setStep(started ? 'started' : 'closed'))}
    />
  );
  return (
    <>
      {run.running ? (
        // Stop takes the focus only where the owner just started the run.
        <Button
          size="sm"
          variant="default"
          loading={run.sending}
          ref={step === 'started' ? focused : undefined}
          onClick={() => void run.stop()}
        >
          {text('ui.kaizen.stop')}
        </Button>
      ) : (
        children(ask)
      )}
      <SentAnswer failed={run.refused} />
      {run.state !== undefined && run.state.of.length > 0 && <RunLines kind={kind} state={run.state} />}
    </>
  );
};
