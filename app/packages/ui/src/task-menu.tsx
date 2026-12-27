import { ActionIcon, Button, Menu, Modal, Stack, Title } from '@mantine/core';
import { Ellipsis } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { AddToBenchForm } from './bench-add.tsx';
import { text } from './message.ts';
import { ScoreTaskForm } from './score-task.tsx';

/** The menu of a finished task's row, each item in a dialog so no row moves: add its issue to the bench, and let the judge score it. */
export const TaskMenu = ({ client, issue, task }: { client: Api; issue: string | null; task: string }): ReactNode => {
  const [asked, setAsked] = useState<'bench' | 'score' | null>(null);
  const close = (): void => setAsked(null);
  return (
    <>
      <Menu position="bottom-end" withinPortal withInitialFocusPlaceholder={false}>
        <Menu.Target>
          <ActionIcon size={30} variant="default" aria-label={text('ui.tasks.menu', { task })}>
            <Ellipsis size={16} aria-hidden />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item disabled={issue === null} onClick={() => setAsked('bench')}>
            {text('ui.bench.add')}
          </Menu.Item>
          <Menu.Item onClick={() => setAsked('score')}>{text('ui.score.open')}</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <Modal
        opened={asked !== null}
        onClose={close}
        size="lg"
        title={`${text(asked === 'score' ? 'ui.score.open' : 'ui.bench.add')}: ${task}`}
        closeButtonProps={{ 'aria-label': text('ui.feature.cancel') }}
      >
        {asked === 'bench' && issue !== null && <AddToBenchForm client={client} issue={issue} />}
        {asked === 'score' && <ScoreTaskForm client={client} task={task} close={close} />}
      </Modal>
    </>
  );
};

/** A finished task to act on: the task to score, and its issue, if it has one, for the bench. */
export interface Acted {
  task: string;
  issue: string | null;
}

/** The actions for ticked tasks: a dialog with the same form as a row's menu, one for each task. */
export const TaskActions = ({ client, tasks }: { client: Api; tasks: readonly Acted[] }): ReactNode => {
  const [asked, setAsked] = useState<{ what: 'bench' | 'score'; tasks: readonly Acted[] } | null>(null);
  const close = (): void => setAsked(null);
  const actions = [
    { what: 'bench', label: text('ui.bench.add'), of: tasks.filter(({ issue }) => issue !== null) },
    { what: 'score', label: text('ui.score.open'), of: tasks },
  ] as const;
  return (
    <>
      {actions.map(({ what, label, of }) => (
        <Button
          key={what}
          size="compact-sm"
          variant="default"
          aria-disabled={of.length === 0}
          onClick={() => of.length > 0 && setAsked({ what, tasks: of })}
        >
          {label}
        </Button>
      ))}
      <Modal
        opened={asked !== null}
        onClose={close}
        size="lg"
        title={text(asked?.what === 'score' ? 'ui.score.open' : 'ui.bench.add')}
        closeButtonProps={{ 'aria-label': text('ui.feature.cancel') }}
      >
        <Stack gap="lg">
          {asked?.tasks.map(({ task, issue }) => (
            <Stack key={task} gap="xs">
              <Title order={3} size="h5">
                {task}
              </Title>
              {asked.what === 'bench' && issue !== null && <AddToBenchForm client={client} issue={issue} />}
              {asked.what === 'score' && <ScoreTaskForm client={client} task={task} close={close} />}
            </Stack>
          ))}
        </Stack>
      </Modal>
    </>
  );
};
