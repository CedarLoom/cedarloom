import './board.css';
import { Anchor, Group, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { Hand } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { type BoardMatrixData, boardMatrix, boardRefs, partialMatrix } from './board-matrix.ts';
import { BoardMatrix } from './board-matrix.tsx';
import { WithFindings } from './findings.tsx';
import { type Answered, dataOf, Failed, failureOf, Shown, useAnswer, useRowsFirst } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { itemOf } from './starts.tsx';
import { hostRoom } from './health-measures.ts';
import { RoomLine } from './room-line.tsx';
import type { Task } from './task-measures.ts';
import { useStuckMinutes } from './use-stuck-minutes.ts';
import { useNow } from './when.tsx';

type Schemas = components['schemas'];

// How often the board reads the watcher's run journal, which the store does not hold.
const REFRESH_MS = 60_000;

// The host's workers against its cap, the next start, and the owner's open steps or why they did not load.
const Slots = ({
  data,
  room,
  steps,
}: {
  data: BoardMatrixData;
  room: ReturnType<typeof hostRoom>;
  steps: ReactNode;
}): ReactNode => (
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
    {steps}
  </Group>
);

// The owner's open steps in scope, which lead to their view.
const StepsLink = ({ count }: { count: number }): ReactNode => (
  <Link to="/board" search={{ tab: 'steps' }} className="badge board-steps" data-tone="warn">
    <Hand size={12} aria-hidden />
    {text('ui.board.steps', { count })}
  </Link>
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

// The owner's steps badge once all are read, an alert when that read failed, or the badge's empty place until then.
const stepsSlot = (
  todo: Schemas['OwnerSteps'] | null,
  failure: string | null,
  keep: (ref: string) => boolean,
  again: () => void,
): ReactNode => {
  if (todo !== null) {
    return <StepsLink count={todo.steps.filter(({ target }) => target === '' || keep(target)).length} />;
  }
  return failure === null ? (
    <span className="badge board-steps" style={{ visibility: 'hidden' }}>
      {text('ui.board.steps', { count: 0 })}
    </span>
  ) : (
    <Failed message={failure} focus={false} again={again} />
  );
};

// The reads the board's tasks are built from beside the task records. Home and Health read the overview, Queue the start
// order: the board and a task's page share their answers.
const useBoardReads = (client: Api) => ({
  overviewRead: useRowsFirst(['overview'], {
    request: () => client.GET('/api/overview'),
    rows: () => client.GET('/api/overview/rows'),
    some: ({ inProgress, pullRequests, ready }) =>
      inProgress.length + pullRequests.length > 0 || ready.some(({ issues }) => issues.length > 0),
  }),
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

/** Repository-by-state task matrix across the watched repositories, with worker slots and a task detail side panel. */
export const Board = ({ client }: { client: Api }): ReactNode => {
  const { overviewRead, queueRead, journal, stuckMinutes } = useBoardReads(client);
  // Tasks reads the local task records: the board shares its answer.
  const tasksRead = useAnswer(['tasks'], () => client.GET('/api/tasks'));
  const todoRead = useAnswer(['todo'], () => client.GET('/api/todo'));
  const now = useNow();
  const again = (): void => {
    overviewRead.again();
    queueRead.again();
  };
  const todo = dataOf(todoRead.answered);
  const todoFailure = failureOf(todoRead.answered);
  const steps = todo?.steps ?? [];
  const tasks = dataOf(tasksRead.answered)?.tasks ?? null;
  const { partial } = overviewRead;
  const matrixOf = partial ? partialMatrix : boardMatrix;
  const answered = joined(overviewRead.answered, queueRead.answered);
  return (
    <Shown answered={answered} again={again} partial={partial} reads="pulls">
      {({ overview, queue }) => (
        <Scoped refs={boardRefs(overview, queue, steps)}>
          {(keep) => {
            const data = matrixOf(overview, { queue, tasks, journal, stuckMinutes, now, keep });
            return (
              <WithFindings
                findings={[
                  ...(todo?.findings ?? []),
                  ...overview.findings,
                  ...queue.findings,
                  ...(journal?.findings ?? []),
                ]}
              >
                <Slots
                  data={data}
                  room={hostRoom(overview)}
                  steps={stepsSlot(todo, todoFailure, keep, todoRead.again)}
                />
                <BoardMatrix data={data} client={client} />
              </WithFindings>
            );
          }}
        </Scoped>
      )}
    </Shown>
  );
};
