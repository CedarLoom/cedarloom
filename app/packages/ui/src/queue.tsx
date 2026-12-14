import { Button, Group, Text, Title } from '@mantine/core';
import { type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { Failed, focused, Load, refusalText } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { ItemLink, itemOf, START_COLUMNS, startCells } from './starts.tsx';

type Queued = components['schemas']['StartQueue'];
type To = 'top' | 'bottom';
type Answered = { count: number; moved: { issue: string; to: To } | { failed: string } };

// The start order changes only with the watcher's poll, at least a minute apart.
const REFRESH_MS = 60_000;

// To top and To bottom for an entry of the local queue, off while it is the only one. cedarloom queue --json gives no
// queue.json position, and its start order shows a move only after the watcher's next poll, so the entries move only to
// the top or the bottom, which need none, and only a lone entry is known to be first and last.
const Moves = ({
  issue,
  alone,
  moving,
  move,
}: {
  issue: string;
  alone: boolean;
  moving: boolean;
  move: (issue: string, to: To) => void;
}): ReactNode => (
  <Group gap="xs" wrap="nowrap">
    {(['top', 'bottom'] as const).map((to) => (
      <Button
        key={to}
        size="compact-sm"
        variant="default"
        aria-label={text('ui.queue.move-label', { to, issue })}
        disabled={moving || alone}
        onClick={() => move(issue, to)}
      >
        {text('ui.queue.move', { to })}
      </Button>
    ))}
  </Group>
);

// The moves with `cedarloom queue move`, one at a time, and the queue its last answer gave, until the next refresh.
const useMoves = (client: Api, refreshed: Queued) => {
  const [moved, setMoved] = useState<Queued | null>(null);
  // A refresh replaces the last move's queue, also one that arrives while a move is under way.
  const [shown, setShown] = useState(refreshed);
  if (shown !== refreshed) {
    setShown(refreshed);
    setMoved(null);
  }
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [moving, setMoving] = useState(false);
  // A second click before the first re-render sees no state change yet.
  const busy = useRef(false);
  const answer = (outcome: Answered['moved']): void =>
    setAnswered((last) => ({ count: (last?.count ?? 0) + 1, moved: outcome }));
  const move = async (issue: string, to: To): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setMoving(true);
    try {
      const { data, error } = await client.POST('/api/queue/move', { body: { issue, to } });
      if (data !== undefined) {
        setMoved(data);
        answer({ issue, to });
        return;
      }
      answer({ failed: refusalText(error) });
    } catch (error) {
      answer({ failed: text('ui.unreachable') });
      throw error;
    } finally {
      busy.current = false;
      setMoving(false);
    }
  };
  const queue = moved ?? refreshed;
  return { queue, answered, moving, move: (issue: string, to: To) => void move(issue, to) };
};

// The rows render anew, the button with them, so a move's answer takes the focus; each answer mounts anew.
const MoveAnswer = ({ moved }: { moved: Answered['moved'] }): ReactNode =>
  'failed' in moved ? (
    <Failed message={moved.failed} focus />
  ) : (
    <Text tabIndex={-1} ref={focused}>
      {`${text('ui.queue.moved', moved)} ${text('ui.queue.later')}`}
    </Text>
  );

// The start order and the unreached entries of a queue answer, with To top and To bottom on each local entry.
const Ordered = ({ client, refreshed }: { client: Api; refreshed: Queued }): ReactNode => {
  const { queue, answered, moving, move } = useMoves(client, refreshed);
  const alone = queue.starts.filter(({ source }) => source === 'queue').length + queue.unreached.length === 1;
  const moves = (issue: string): ReactNode => <Moves issue={issue} alone={alone} moving={moving} move={move} />;
  return (
    <Scoped refs={[...queue.starts.map(({ repo }) => repo), ...queue.unreached]}>
      {(keep) => <Listed queue={queue} keep={keep} answered={answered} moves={moves} />}
    </Scoped>
  );
};

// The starts in scope keep their positions in the whole start order.
const Listed = ({
  queue,
  keep,
  answered,
  moves,
}: {
  queue: Queued;
  keep: (ref: string) => boolean;
  answered: Answered | null;
  moves: (issue: string) => ReactNode;
}): ReactNode => {
  const unreached = queue.unreached.filter(keep);
  return (
    <WithFindings findings={queue.findings}>
      {answered !== null && <MoveAnswer key={answered.count} moved={answered.moved} />}
      <Title order={2} size="h4">
        {text('ui.queue.order')}
      </Title>
      <Listing
        columns={[...START_COLUMNS, 'move']}
        numbers={['position']}
        empty={text('ui.empty')}
        rows={queue.starts.flatMap((start, index) =>
          keep(start.repo)
            ? [
                [
                  `${itemOf(start)} ${String(index)}`,
                  ...startCells(start, index),
                  start.source === 'queue' ? moves(itemOf(start)) : null,
                ],
              ]
            : [],
        )}
      />
      {unreached.length > 0 && (
        <>
          <Title order={2} size="h4">
            {text('ui.queue.unreached')}
          </Title>
          <Listing
            columns={['what', 'move']}
            rows={unreached.map((issue) => [issue, <ItemLink item={issue} />, moves(issue)])}
          />
        </>
      )}
    </WithFindings>
  );
};

/** What the watcher starts next, from every source, in its start order; the entries of the owner's local queue move. */
export const Queue = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/queue')} every={REFRESH_MS}>
    {(refreshed) => <Ordered client={client} refreshed={refreshed} />}
  </Load>
);
