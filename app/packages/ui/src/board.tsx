import { Anchor, Group, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { type BoardMatrixData, boardMatrix, boardRefs, partialMatrix } from './board-matrix.ts';
import { BOARD_COLUMNS, BoardMatrix } from './board-matrix.tsx';
import { useBoardReads } from './board-read.ts';
import { WithFindings } from './findings.tsx';
import { InNote } from './frame.tsx';
import { ListingSkeleton, None } from './listing.tsx';
import { type Answered, dataOf, FailedAnswer, Shown } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { itemOf } from './starts.tsx';
import { hostRoom } from './health-measures.ts';
import { RoomLine } from './room-line.tsx';
import { useRecentTasks } from './task-reads.ts';
import { modeIn, type WatchedRepos } from './watched-repos.ts';
import { useNow } from './when.tsx';
import { type ModeChange, useWorkModes, WorkModeControl } from './work-mode.tsx';

type Schemas = components['schemas'];

// The host's workers against its cap, and the next start.
const Slots = ({ data, room }: { data: BoardMatrixData; room: ReturnType<typeof hostRoom> }): ReactNode => (
  <Group gap="md">
    {room === null ? (
      data.slots !== null && <Text fw={600}>{text('ui.board.slots', data.slots)}</Text>
    ) : (
      <RoomLine room={room} />
    )}
    {data.next === null ? (
      <Text>{text('ui.board.next', { next: null })}</Text>
    ) : (
      <Text>
        {text('ui.board.next-label')}{' '}
        {data.next.url === null ? (
          data.next.issue
        ) : (
          <Anchor href={data.next.url} target="_blank" rel="noreferrer">
            {data.next.issue ?? itemOf(data.next)}
          </Anchor>
        )}{' '}
        {data.next.title}
      </Text>
    )}
  </Group>
);

// The overview and the start order as one answer, with the overview's age; unreachable or refused when either is.
const joined = (
  overview: Answered<Schemas['WatcherOverview']>,
  queue: Answered<Schemas['StartQueue']>,
): Answered<{ overview: Schemas['WatcherOverview']; queue: Schemas['StartQueue'] }> => {
  if (overview === 'unreachable' || queue === 'unreachable') return 'unreachable';
  if (overview === null || queue === null) return null;
  if (overview.answer.error !== undefined) return { answer: overview.answer, kept: overview.kept };
  if (queue.answer.error !== undefined) return { answer: queue.answer, kept: queue.kept };
  return {
    answer: { response: overview.answer.response, data: { overview: overview.answer.data, queue: queue.answer.data } },
    kept: overview.kept,
  };
};

// Whether a project takes new work, also while the list of the watched ones is not read.
const buildsIn = (watched: WatchedRepos, repo: string): boolean => {
  const mode = modeIn(watched, repo);
  return mode === null || mode === 'active';
};

// The work mode of a project of the watched ones, nothing while their list is not read.
const ModeCell = ({
  client,
  watched,
  repo,
  done,
}: {
  client: Api;
  watched: WatchedRepos;
  repo: string;
  done: (change: ModeChange) => void;
}): ReactNode => {
  const mode = modeIn(watched, repo);
  return mode === null || mode === undefined ? (
    <None />
  ) : (
    <WorkModeControl client={client} repo={repo} mode={mode} done={done} />
  );
};

/** One row per watched project: its tasks by state, listed in the side column, and its work mode. */
export const Board = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const { overviewRead, queueRead, journal, stuckMinutes, links } = useBoardReads(client);
  const tasksRead = useRecentTasks(client);
  const tasks = dataOf(tasksRead.answered)?.tasks ?? null;
  const now = useNow();
  const { done, said } = useWorkModes(client, watched);
  const projects = (dataOf(watched.answered)?.repos ?? []).map(({ repo }) => repo);
  const builds = (repo: string): boolean => buildsIn(watched, repo);
  const options = { tasks, journal, stuckMinutes, now, links, projects, builds };
  const again = (): void => {
    overviewRead.again();
    queueRead.again();
  };
  const { partial } = overviewRead;
  const matrixOf = partial ? partialMatrix : boardMatrix;
  // The rows come in one piece: a project without a task is known only from the watched ones.
  const answered = watched.answered === null ? null : joined(overviewRead.answered, queueRead.answered);
  return (
    <>
      {said}
      <Shown
        answered={answered}
        again={again}
        partial={partial}
        reads="pulls"
        pending={<ListingSkeleton columns={BOARD_COLUMNS} lines={2} reads="pulls" />}
      >
        {({ overview, queue }) => (
          <Scoped refs={[...projects, ...boardRefs(overview, queue)]}>
            {(keep) => {
              const data = matrixOf(overview, { ...options, queue, keep });
              return (
                <WithFindings findings={[...overview.findings, ...queue.findings, ...(journal?.findings ?? [])]}>
                  <InNote>
                    <FailedAnswer answered={watched.answered} again={watched.again} />
                  </InNote>
                  <BoardMatrix
                    data={data}
                    client={client}
                    modeCell={(repo) => <ModeCell client={client} watched={watched} repo={repo} done={done} />}
                  />
                  <Slots data={data} room={hostRoom(overview)} />
                </WithFindings>
              );
            }}
          </Scoped>
        )}
      </Shown>
    </>
  );
};
