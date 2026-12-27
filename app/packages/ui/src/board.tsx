import { Anchor, Group, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { type BoardMatrixData, boardMatrix, boardRefs, partialMatrix } from './board-matrix.ts';
import { BOARD_COLUMNS, BoardMatrix } from './board-matrix.tsx';
import { WithFindings } from './findings.tsx';
import { InNote } from './frame.tsx';
import { ListingSkeleton } from './listing.tsx';
import { type Answered, dataOf, FailedAnswer, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { useNewWork } from './new-work.tsx';
import type { components } from './openapi.d.ts';
import { useOverview } from './overview-read.ts';
import { Scoped } from './repo-scope.tsx';
import { itemOf } from './starts.tsx';
import { hostRoom } from './health-measures.ts';
import { RoomLine } from './room-line.tsx';
import type { Task } from './task-measures.ts';
import { useStuckMinutes } from './use-stuck-minutes.ts';
import { modeIn, type WatchedRepos } from './watched-repos.ts';
import { useNow } from './when.tsx';

type Schemas = components['schemas'];

// How often the board reads the watcher's run journal, which the store does not hold.
const REFRESH_MS = 60_000;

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

// The reads the board's tasks are built from beside the task records. Home and Health read the overview, Queue the start
// order: the board and a task's page share their answers.
const useBoardReads = (client: Api) => ({
  overviewRead: useOverview(client),
  queueRead: useAnswer(['queue'], () => client.GET('/api/queue')),
  journal: dataOf(useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS).answered),
  stuckMinutes: useStuckMinutes(client),
});

/**
 * The board's data across every watched repository with `tasks`, the task records the caller read, refreshed with the
 * watcher's poll; null until the overview and the start order are read.
 */
export const useBoardMatrix = (client: Api, tasks: readonly Task[]): BoardMatrixData | null => {
  const { overviewRead, queueRead, journal, stuckMinutes } = useBoardReads(client);
  const now = useNow();
  const overview = dataOf(overviewRead.answered);
  const queue = dataOf(queueRead.answered);
  if (overview === null || queue === null) return null;
  return (overviewRead.partial ? partialMatrix : boardMatrix)(overview, { queue, tasks, journal, stuckMinutes, now });
};

// Whether a project takes new work, also while the list of the watched ones is not read.
const buildsIn = (watched: WatchedRepos, repo: string): boolean => {
  const mode = modeIn(watched, repo);
  return mode === null || mode === 'build';
};

/** One row per watched project: its tasks by state, listed in the side column, and whether it takes new work. */
export const Board = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const { overviewRead, queueRead, journal, stuckMinutes } = useBoardReads(client);
  // Tasks reads the local task records: the board shares its answer.
  const tasksRead = useAnswer(['tasks'], () => client.GET('/api/tasks'));
  const tasks = dataOf(tasksRead.answered)?.tasks ?? null;
  const now = useNow();
  const newWork = useNewWork(client, watched);
  const projects = (dataOf(watched.answered)?.repos ?? []).map(({ repo }) => repo);
  const options = { tasks, journal, stuckMinutes, now, projects, builds: (repo: string) => buildsIn(watched, repo) };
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
      {newWork.said}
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
                  <BoardMatrix data={data} client={client} newWork={newWork.cell} />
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
