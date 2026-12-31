import { endedInQueue, loginCommand, type OwnerSteps, shellLine } from '@cedarloom/core';
import { Anchor, Button, Group, List, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { Check, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { SentAnswer } from './action.tsx';
import type { useAttentionAnswers } from './attention.tsx';
import { browserChoice } from './browser-choice.ts';
import { CopyLine } from './copy-line.tsx';
import { dataOf, type Renewed, useAnswer } from './load.tsx';
import { MachineAgents, machineDone } from './machine-step.tsx';
import { text } from './message.ts';
import { InstallLine, SETUP_PROJECT } from './no-project.tsx';
import type { components } from './openapi.d.ts';
import type { Task } from './task-measures.ts';
import { useStart } from './top-bar.tsx';
import { commandMissing, type WatchedRepos } from './watched-repos.ts';
import { useWorkModes, WorkModeControl } from './work-mode.tsx';

type Answers = ReturnType<typeof useAttentionAnswers>;

// Whether this browser hid the list while a project is watched.
const firstStepsChoice = browserChoice('cedarloom-first-steps', ['shown', 'hidden']);

/**
 * Whether the list is due beside a watched project: no task ran yet and it was not hidden. `recent` holds the recent
 * tasks that ran, null until read; only where it holds none are those of all time read. `reading` while that read runs,
 * so the list pushes nothing down.
 */
export const useFirstTaskDue = (
  client: Api,
  recent: readonly Task[] | null,
): { due: boolean; reading: boolean; hide: () => void } => {
  const open = firstStepsChoice.use() !== 'hidden' && recent?.length === 0;
  const every = useAnswer(['tasks'], open ? () => client.GET('/api/tasks', { params: { query: {} } }) : null);
  const all = dataOf(every.answered);
  const due = open && all !== null && !all.tasks.some((task) => task.end !== null && !endedInQueue(task));
  return { due, reading: open && every.answered === null, hide: () => firstStepsChoice.choose('hidden') };
};

// gh's command where its words ask for it, else the step's page, which says how for each host.
const LoginWay = ({ step }: { step: OwnerSteps['steps'][number] }): ReactNode => {
  const command = loginCommand(step.reason);
  if (command !== null) return <CopyLine line={command} />;
  return 'page' in step ? (
    <Text size="sm">
      <Anchor inherit href={step.page}>
        {step.page}
      </Anchor>
    </Text>
  ) : (
    <CopyLine line={shellLine(step.command)} />
  );
};

// A step with whether it is done, no mark while the computer cannot tell, and `children`, how to do it.
const Step = ({
  step,
  done,
  children,
}: {
  step: 'install' | 'agents' | 'login' | 'setup' | 'build' | 'start' | 'ready';
  done: boolean | null;
  children?: ReactNode;
}): ReactNode => (
  <List.Item>
    <Group component="span" gap="xs" display="inline-flex">
      {text('ui.home.step', { step })}
      {done !== null && (
        <Text component="span" size="xs" c="dimmed">
          {done && <Check size={12} aria-hidden />} {text('ui.home.step-state', { state: done ? 'done' : 'open' })}
        </Text>
      )}
    </Group>
    {children}
  </List.Item>
);

// The top bar's Start, while the watcher does not run.
const StartStep = ({ client, running }: { client: Api; running: boolean | null }): ReactNode => {
  const { sending, failed, start } = useStart(client);
  return (
    <Step step="start" done={running}>
      {running === false && (
        <Stack gap={4} align="flex-start">
          <Button
            size="compact-sm"
            variant="default"
            leftSection={<Play size={12} aria-hidden />}
            // Not `loading`, which disables the button and loses the focus.
            aria-busy={sending}
            onClick={sending ? undefined : start}
          >
            {text('ui.fix.cli', { label: 'start' })}
          </Button>
          <SentAnswer failed={failed} />
        </Stack>
      )}
    </Step>
  );
};

// The computer's agents, which only the command tells.
const AgentsStep = ({
  client,
  machine,
  missing,
}: {
  client: Api;
  machine: Renewed<components['schemas']['MachineSetup']>;
  missing: boolean;
}): ReactNode => (
  <Step step="agents" done={missing ? null : machineDone(dataOf(machine.answered))}>
    {!missing && <MachineAgents client={client} machine={machine} />}
  </Step>
);

// Whether the computer's owner is logged in, null until the steps are read, with the way to log in while not.
const LoginStep = ({ steps }: { steps: OwnerSteps['steps'] | undefined }): ReactNode => {
  const login = steps?.find(({ kind }) => kind === 'login');
  return (
    <Step step="login" done={steps === undefined ? null : login === undefined}>
      {login !== undefined && <LoginWay step={login} />}
    </Step>
  );
};

const SetupStep = ({ repos }: { repos: readonly unknown[] | null }): ReactNode => {
  const done = repos === null ? null : repos.length > 0;
  return (
    <Step step="setup" done={done}>
      {done !== true && <CopyLine line={SETUP_PROJECT} />}
    </Step>
  );
};

const ReadyStep = ({ overview }: { overview: components['schemas']['WatcherOverview'] | null }): ReactNode => (
  <Step step="ready" done={overview === null ? null : overview.ready.length + overview.inProgress.length > 0}>
    <Text size="sm">
      <Anchor inherit renderRoot={(props) => <Link to="/tickets" {...props} />}>
        {text('ui.home.open-tickets')}
      </Anchor>
    </Text>
  </Step>
);

// The work mode of one project, an Active one if any, and what Maintain does.
const BuildStep = ({
  client,
  repos,
}: {
  client: Api;
  repos: components['schemas']['WatchedRepos']['repos'] | null;
}): ReactNode => {
  const { done, said } = useWorkModes(client);
  const active = repos?.find(({ workMode }) => workMode === 'active');
  const project = active ?? repos?.[0];
  return (
    <Step step="build" done={repos === null ? null : active !== undefined}>
      <Text size="sm">{text('ui.home.maintain')}</Text>
      {project !== undefined && (
        <Group gap="xs">
          <Text size="sm">{project.repo}</Text>
          <WorkModeControl client={client} repo={project.repo} mode={project.workMode} done={done} />
        </Group>
      )}
      {said}
    </Step>
  );
};

/**
 * The steps up to the first task, in order, each with whether it is done, as far as the computer can tell. With `hide`,
 * a button that hides the list.
 */
export const FirstSteps = ({
  client,
  watched,
  machine,
  answers,
  hide,
}: {
  client: Api;
  watched: WatchedRepos;
  machine: Renewed<components['schemas']['MachineSetup']>;
  answers: Answers;
  hide?: () => void;
}): ReactNode => {
  const missing = commandMissing(watched);
  const repos = dataOf(watched.answered)?.repos ?? null;
  const running = dataOf(answers.runs.answered)?.running ?? null;
  return (
    <Stack align="flex-start" gap="xs">
      {/* An item shrinks to the page, else the mode slider's width holds it wider than a phone. */}
      <List
        type="ordered"
        size="sm"
        spacing="sm"
        w="100%"
        styles={{ itemWrapper: { maxWidth: '100%' }, itemLabel: { maxWidth: '100%' } }}
      >
        <Step step="install" done={!missing}>
          {missing && <InstallLine />}
        </Step>
        <AgentsStep client={client} machine={machine} missing={missing} />
        <LoginStep steps={dataOf(answers.steps.answered)?.steps} />
        <SetupStep repos={repos} />
        <BuildStep client={client} repos={repos} />
        <StartStep client={client} running={missing ? null : running} />
        <ReadyStep overview={dataOf(answers.overview.answered)} />
      </List>
      {hide !== undefined && (
        <Button size="compact-sm" variant="subtle" onClick={hide}>
          {text('ui.home.hide-steps')}
        </Button>
      )}
    </Stack>
  );
};
