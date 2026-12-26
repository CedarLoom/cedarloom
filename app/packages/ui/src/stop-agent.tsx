import './stop-agent.css';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import type { RunningJob } from './board-matrix.ts';
import { useReadOnly } from './client-context.ts';
import { Failed } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';

// The reads that show an agent at work.
const SHOWN_IN = ['overview', 'journal', 'tasks', 'queue'];

/** Stopping an agent of a page: `ask` opens the question, `stopped` holds the jobs the command stopped, `dialog` is the question. */
export interface AgentStop {
  ask: (job: RunningJob) => void;
  stopped: readonly RunningJob[];
  dialog: ReactNode;
  /** Takes the focus where the button that had it is gone. */
  home: RefObject<HTMLElement | null>;
}

const Dialog = ({
  job,
  open,
  close,
  home,
  sending,
  failed,
  stop,
}: {
  job: RunningJob | null;
  open: boolean;
  close: () => void;
  home: AgentStop['home'];
  sending: boolean;
  failed: string | null;
  stop: (job: RunningJob) => Promise<void>;
}): ReactNode => (
  <Modal
    opened={open}
    onClose={close}
    className="agent-dialog"
    title={text('ui.stop.ask')}
    closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
    onExitTransitionEnd={() => {
      if (document.activeElement === document.body) home.current?.focus({ preventScroll: true });
    }}
  >
    {job !== null && (
      <Stack gap="md">
        <Text size="sm">{text('ui.stop.lost', { task: job.task })}</Text>
        <Group gap="xs" justify="flex-end">
          {/* The focus starts on Cancel, so a held Enter key stops nothing. */}
          <Button size="xs" variant="default" disabled={sending} onClick={close} data-autofocus>
            {text('ui.feature.cancel')}
          </Button>
          <Button size="xs" color="red.9" loading={sending} onClick={() => void stop(job)}>
            {text('ui.stop.confirm')}
          </Button>
        </Group>
        {failed !== null && <Failed message={failed} focus />}
      </Stack>
    )}
  </Modal>
);

const useReadAnew = (): (() => Promise<unknown>) => {
  const queries = useQueryClient();
  return () => Promise.all(SHOWN_IN.map((read) => queries.invalidateQueries({ queryKey: [read] })));
};

/**
 * Stops one agent of the page with `cedarloom cancel` after one question. The page holds the question, not the agent's row, so a
 * refusal stays readable when the row goes meanwhile. A refusal shows in the question, and only the command's success counts as stopped.
 */
export const useAgentStop = (client: Api): AgentStop => {
  const readAnew = useReadAnew();
  const home = useRef<HTMLElement>(null);
  const [asked, setAsked] = useState<RunningJob | null>(null);
  const [open, setOpen] = useState(false);
  const [stopped, setStopped] = useState<readonly RunningJob[]>([]);
  const stopping = useRequest(async (job: RunningJob) =>
    accepted(await client.POST('/api/watcher/stop', { body: { task: job.task, job: job.job } })),
  );
  const stop = async (job: RunningJob): Promise<void> => {
    if (await stopping.send(job)) {
      setStopped((before) => [...before, job]);
      setOpen(false);
    }
    await readAnew();
  };
  return {
    ask: (job) => {
      stopping.reset();
      setAsked(job);
      setOpen(true);
    },
    stopped,
    dialog: (
      <Dialog
        job={asked}
        open={open}
        close={() => {
          if (!stopping.sending) setOpen(false);
        }}
        home={home}
        sending={stopping.sending}
        failed={stopping.error}
        stop={stop}
      />
    ),
    home,
  };
};

/** Stop of a running agent, which asks first; Stopped once the command did it, and nothing where the app only reads. */
export const StopAgent = ({ job, stop }: { job: RunningJob | null; stop: AgentStop }): ReactNode =>
  useReadOnly() || job === null ? null : <StopButton job={job} stop={stop} />;

const StopButton = ({ job, stop: { ask, stopped, home } }: { job: RunningJob; stop: AgentStop }): ReactNode => {
  const button = useRef<HTMLButtonElement>(null);
  const done = stopped.some((one) => one.job === job.job);
  useLayoutEffect(() => {
    const shown = button.current;
    // Runs before the button leaves the page, which would drop the focus to its start.
    return () => {
      if (shown !== null && shown === document.activeElement) home.current?.focus({ preventScroll: true });
    };
  }, [home]);
  return (
    <Button
      ref={button}
      className="agent-stop"
      size="compact-sm"
      variant="default"
      miw="6rem"
      aria-label={text('ui.stop.action-task', { done: String(done), task: job.task })}
      aria-disabled={done}
      {...(done ? { 'data-disabled': true } : { onClick: () => ask(job) })}
    >
      {/* Both words lie in one cell, so the change moves no text. */}
      <span className="agent-stop-words">
        {[false, true].map((word) => (
          <span key={String(word)} data-shown={word === done}>
            {text('ui.stop.action', { done: String(word) })}
          </span>
        ))}
      </span>
    </Button>
  );
};
