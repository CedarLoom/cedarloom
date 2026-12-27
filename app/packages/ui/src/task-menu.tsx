import { ActionIcon, Button, Menu, Modal, Stack, Title } from '@mantine/core';
import { Ellipsis } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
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

/** The actions for ticked tasks: a dialog with the same form as a row's menu, one for each task, which Cancel takes out. */
export const TaskActions = ({ client, tasks }: { client: Api; tasks: readonly Acted[] }): ReactNode => {
  const [asked, setAsked] = useState<{ what: 'bench' | 'score'; tasks: readonly Acted[] } | null>(null);
  const close = (): void => setAsked(null);
  const list = useRef<HTMLDivElement>(null);
  const drop = (task: string): void => {
    const left = asked?.tasks.filter((one) => one.task !== task) ?? [];
    setAsked(asked === null || left.length === 0 ? null : { ...asked, tasks: left });
    // The pressed Cancel is gone, so the focus stays in the dialog.
    list.current?.focus({ preventScroll: true });
  };
  // Two records of one issue are one task to score and to add.
  const each = [...new Map(tasks.map((one) => [one.task, one])).values()];
  const actions = [
    { what: 'bench', label: text('ui.bench.add'), of: each.filter(({ issue }) => issue !== null) },
    { what: 'score', label: text('ui.score.open'), of: each },
  ] as const;
  return (
    <>
      {actions.map(({ what, label, of }) => (
        <Button
          key={what}
          size="compact-sm"
          variant="default"
          aria-disabled={of.length === 0}
          {...(of.length === 0 ? { 'data-disabled': true } : { onClick: () => setAsked({ what, tasks: of }) })}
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
        <Stack gap="lg" ref={list} tabIndex={-1}>
          {asked?.tasks.map(({ task, issue }) => (
            <Stack key={task} gap="xs">
              <Title order={3} size="h5">
                {task}
              </Title>
              {asked.what === 'bench' && issue !== null && <AddToBenchForm client={client} issue={issue} />}
              {asked.what === 'score' && <ScoreTaskForm client={client} task={task} close={() => drop(task)} />}
            </Stack>
          ))}
        </Stack>
      </Modal>
    </>
  );
};
