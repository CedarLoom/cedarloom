import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { dataOf, focused, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { ChecksBadge, MergeBadges, NeedsYou } from './pull-badges.tsx';
import { Checks, type Pull, Reviews, Timeline, WorkersBefore, WorkersNow } from './pull-parts.tsx';
import { RowAction } from './row-action.tsx';
import { pullFix } from './row-actions.ts';
import { findTaskForRef } from './score-parts.ts';
import { Section } from './section.tsx';
import { ItemLink, itemOf } from './starts.tsx';
import { costText, numberText } from './task-format.ts';
import { taskKey } from './task-measures.ts';
import { Tiles } from './tiles.tsx';
import { When } from './when.tsx';

const EVERY_MS = 60_000;

const isOpen = ({ status }: Pull): boolean => status === 'open' || status === 'draft';

const Header = ({ pull }: { pull: Pull }): ReactNode => (
  <Stack gap="xs">
    <Title order={2}>{pull.title}</Title>
    <Group gap="md">
      <Text c="dimmed">{itemOf(pull)}</Text>
      {pull.author !== null && <Text c="dimmed">{text('ui.pull.author', { author: pull.author })}</Text>}
      <Text c="dimmed">
        {text('ui.pull.event', { key: 'opened', event: 'opened' })} <When time={pull.createdAt} />
      </Text>
      <Anchor href={pull.url}>{text('ui.pull.changes')}</Anchor>
    </Group>
    <Group gap="xs">
      <StatusBadge kind="pull" status={pull.status}>
        {text('ui.pull.status', { status: pull.status })}
      </StatusBadge>
      {isOpen(pull) && (
        <>
          <ChecksBadge checks={pull.checks} />
          <MergeBadges {...pull} />
        </>
      )}
    </Group>
  </Stack>
);

// What keeps an open pull request from its merge: what the owner has to do, then the branch rules, then the watcher's last word.
const Waits = ({ pull, client }: { pull: Pull; client: Api }): ReactNode => (
  <Section title={text('ui.pull.section', { section: 'waits' })}>
    <Stack gap="xs" align="flex-start">
      {pull.needsOwner !== null && (
        <Text component="div">
          <NeedsYou reason={pull.needsOwner} />
        </Text>
      )}
      {pull.unmet !== null && <Text>{text('ui.pull.unmet', { rules: pull.unmet })}</Text>}
      {pull.watcher !== null && <Text>{text('ui.pull.watcher', { said: pull.watcher })}</Text>}
      {pull.needsOwner === null && pull.unmet === null && pull.watcher === null && (
        <Text>{text('ui.pull.empty', { section: 'waits' })}</Text>
      )}
      <RowAction client={client} fix={pullFix(pull)} />
    </Stack>
  </Section>
);

// The task the pull request belongs to, linked once the task records hold it.
const TaskOf = ({ pull, client }: { pull: Pull; client: Api }): ReactNode => {
  const { task, repo, number } = pull;
  const answered = useAnswer(['tasks'], task === null ? null : () => client.GET('/api/tasks')).answered;
  if (task === null) return <Text>{text('ui.pull.empty', { section: 'task' })}</Text>;
  const found = findTaskForRef(dataOf(answered)?.tasks ?? [], { repo, issue: task.issue, pr: number });
  return (
    <Group gap="md">
      {task.title !== null && <Text>{task.title}</Text>}
      {task.issue !== null && <ItemLink item={itemOf({ repo, number: task.issue })} />}
      {task.tracker !== null && <Text>{task.tracker}</Text>}
      {found !== null && (
        <Anchor renderRoot={(props) => <Link to="/tasks/$taskId" params={{ taskId: taskKey(found) }} {...props} />}>
          {text('ui.pull.task-link')}
        </Anchor>
      )}
    </Group>
  );
};

const PullTiles = ({ pull }: { pull: Pull }): ReactNode => (
  <Tiles
    tiles={[
      {
        name: text('ui.pull.tile', { tile: 'follow_ups' }),
        value: pull.followUps === null ? text('ui.pull.unknown') : String(pull.followUps),
      },
      {
        name: text('ui.pull.tile', { tile: 'cost' }),
        value: pull.task?.cost_usd == null ? text('ui.pull.unknown') : costText(pull.task.cost_usd),
        ...(pull.workers.length > 0 && { detail: text('ui.pull.tile', { tile: 'cost_running' }) }),
      },
      {
        name: text('ui.pull.tile', { tile: 'score' }),
        value: pull.task?.score == null ? text('ui.pull.unknown') : numberText(pull.task.score),
        ...(isOpen(pull) && { detail: text('ui.pull.tile', { tile: 'score_open' }) }),
      },
    ]}
  />
);

/** One pull request, `reference` as owner/repo#n: what it waits for first, then its workers, checks, reviews and history. */
export const PullPage = ({ client, reference }: { client: Api; reference: string }): ReactNode => (
  <Stack>
    <Button
      variant="subtle"
      style={{ alignSelf: 'flex-start' }}
      ref={focused}
      renderRoot={(props) => <Link to="/pulls" {...props} />}
    >
      {text('ui.pull.back')}
    </Button>
    <Load
      queryKey={['pull', reference]}
      request={() => client.GET('/api/pulls/view', { params: { query: { ref: reference } } })}
      every={EVERY_MS}
      reads="pulls"
    >
      {(pull) => (
        <WithFindings findings={pull.findings}>
          <Header pull={pull} />
          {isOpen(pull) && <Waits pull={pull} client={client} />}
          {(isOpen(pull) || pull.workers.length > 0) && <WorkersNow workers={pull.workers} />}
          <PullTiles pull={pull} />
          <Checks {...pull} />
          <Reviews {...pull} />
          <Timeline {...pull} />
          <WorkersBefore jobs={pull.jobs} />
          <Section title={text('ui.pull.section', { section: 'task' })}>
            <TaskOf pull={pull} client={client} />
          </Section>
        </WithFindings>
      )}
    </Load>
  </Stack>
);
