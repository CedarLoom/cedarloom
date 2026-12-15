import './board.css';
import { Anchor, Group, Stack, Text, Title, VisuallyHidden } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { Hand } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { CapBar } from './cap-bar.tsx';
import { CapChange } from './cap-change.tsx';
import { WithFindings } from './findings.tsx';
import { type Answered, Load, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { ShowAll } from './show-all.tsx';
import { itemOf, jobStatusText, workText } from './starts.tsx';
import { tokensText } from './task-format.ts';
import { When } from './when.tsx';
import {
  type BlockedCard,
  type DoneCard,
  type Linked,
  type ProgressCard,
  type ReadyCard,
  type ReviewCard,
  repoHue,
  type Usage,
  type WorkBoard,
  workBoard,
} from './work-board.ts';

type Schemas = components['schemas'];
type Column = 'ready' | 'progress' | 'review' | 'done';

// The overview and the start order change with the watcher's poll, at least a minute apart; the owner's steps load once.
const REFRESH_MS = 60_000;

// The cards of the blocked and done lists before Show all.
const FIRST = 10;

const Chip = ({ tone = 'neutral', children }: { tone?: 'neutral' | 'accent'; children: ReactNode }): ReactNode => (
  <span className="badge" data-tone={tone}>
    {children}
  </span>
);

// A card in its repository's color, 3:1 in both themes at 57%; a held one is hatched to read apart without color.
const Card = ({
  repo,
  label,
  held = false,
  children,
}: {
  repo: string;
  label: string;
  held?: boolean;
  children: ReactNode;
}): ReactNode => (
  <li className="board-card" data-held={held} style={{ borderLeftColor: `oklch(57% 0.14 ${String(repoHue(repo))})` }}>
    <Text size="xs" c="dimmed">
      {label}
    </Text>
    {children}
  </li>
);

// The card's one link: its title, or the issue it names when it has none.
const TitleLink = ({ item }: { item: Linked }): ReactNode => (
  <Anchor href={item.url} fw={600} size="sm" underline="hover">
    {item.title === '' ? itemOf(item) : item.title}
  </Anchor>
);

const Meta = ({ children }: { children: ReactNode }): ReactNode => <Group gap={4}>{children}</Group>;

const RankAndSize = ({ rank, size }: { rank: string | null; size: string | null }): ReactNode => (
  <>
    {rank !== null && <Chip>{rank}</Chip>}
    {size !== null && <Chip>{text('ui.board.size', { size })}</Chip>}
  </>
);

const Ready = ({ card }: { card: ReadyCard }): ReactNode => (
  <Card repo={card.repo} label={itemOf(card)}>
    <TitleLink item={card} />
    <Meta>
      <Chip tone="accent">{text('ui.board.position', { position: card.position })}</Chip>
      <RankAndSize rank={card.rank} size={card.size} />
      {card.unblocks !== null && card.unblocks > 0 && (
        <Chip>{text('ui.board.unblocks', { count: card.unblocks })}</Chip>
      )}
    </Meta>
  </Card>
);

const Blocked = ({ card }: { card: BlockedCard }): ReactNode => (
  <Card repo={card.repo} label={itemOf(card)} held>
    <TitleLink item={card} />
    <Meta>
      <RankAndSize rank={card.rank} size={card.size} />
      {card.blockers.map(({ ref, url }) => (
        <StatusBadge key={ref} kind="start" status="held">
          <Anchor href={url} c="inherit" size="xs" fw={600}>
            {text('ui.board.blocked-by', { blocker: ref })}
          </Anchor>
        </StatusBadge>
      ))}
    </Meta>
  </Card>
);

// A job's tokens against its cap: a meter where both are known, else the tokens and the cap in words.
const Tokens = ({ job, tokens: { used, cap } }: { job: string; tokens: Usage }): ReactNode => {
  const value = text('ui.board.tokens', { used: tokensText(used), cap: cap === null ? null : tokensText(cap) });
  return (
    <Group gap="xs" wrap="nowrap">
      {used !== null && cap !== null && (
        <CapBar used={used} cap={cap} label={text('ui.board.tokens-meter', { job })} value={value} />
      )}
      <Text size="xs">{value}</Text>
    </Group>
  );
};

// A coordinator's card lists each of its issues as its own link; a job of an issue or pull request takes a new cap.
const Progress = ({ card, client }: { card: ProgressCard; client: Api }): ReactNode => {
  const label = `${card.repo}${card.items.map(({ number }) => ` #${String(number)}`).join('')}`;
  return (
    <Card repo={card.repo} label={label}>
      {card.items.map((item) => (
        <TitleLink key={item.url} item={item} />
      ))}
      <Meta>
        <StatusBadge kind="job" status={card.status}>
          {jobStatusText(card.status)}
        </StatusBadge>
        <Chip>{workText(card.kind)}</Chip>
      </Meta>
      <Text size="xs" c="dimmed">
        {text('ui.column', { column: 'started' })} <When time={card.started} />
      </Text>
      {card.tokens !== null && <Tokens job={label} tokens={card.tokens} />}
      {card.task !== null && <CapChange client={client} task={card.task} double={card.tokens?.cap != null} />}
    </Card>
  );
};

// A pull request that a usage cap stopped takes more usage on its own number.
const Review = ({ card, client }: { card: ReviewCard; client: Api }): ReactNode => (
  <Card repo={card.repo} label={itemOf(card)}>
    <TitleLink item={card} />
    <Meta>
      <StatusBadge kind="checks" status={card.checks}>
        {text('ui.checks', { checks: card.checks })}
      </StatusBadge>
      <StatusBadge kind="merge" status={card.mergeState}>
        {text('ui.merge-state', { state: card.mergeState })}
      </StatusBadge>
      <Chip>{text('ui.board.follow-ups', { count: card.followUps })}</Chip>
    </Meta>
    {card.needsOwner !== null && (
      <Text size="xs" className="board-needs">
        <Hand size={12} aria-hidden />
        {text('ui.board.needs-owner', { reason: card.needsOwner })}
      </Text>
    )}
    {card.capped && <CapChange client={client} task={itemOf(card)} approve />}
  </Card>
);

const Done = ({ card }: { card: DoneCard }): ReactNode => (
  <Card repo={card.repo} label={itemOf(card)}>
    <TitleLink item={card} />
    <Text size="xs" c="dimmed">
      {text('ui.column', { column: 'merged' })} <When time={card.mergedAt} />
    </Text>
  </Card>
);

// A lane of `cards`, the first `first` of them before Show all; a labeled group, since axe over a named section crashes Firefox.
const Lane = ({
  column,
  cards,
  first = cards.length,
  children,
}: {
  column: Column;
  cards: ReactNode[];
  first?: number;
  children?: ReactNode;
}): ReactNode => (
  <div className="board-lane" role="group" aria-labelledby={`board-${column}`}>
    <Group gap="xs" justify="space-between" wrap="nowrap">
      <Title order={2} size="h5" id={`board-${column}`}>
        {text('ui.board.column', { column })}{' '}
        <VisuallyHidden component="span">{text('ui.board.count', { count: cards.length })}</VisuallyHidden>
      </Title>
      <span className="board-count" aria-hidden>
        {String(cards.length)}
      </span>
    </Group>
    {cards.length > 0 ? (
      <ShowAll items={cards} count={first}>
        {(shown) => <ul className="board-cards">{shown}</ul>}
      </ShowAll>
    ) : (
      <Text size="sm" c="dimmed">
        {text('ui.empty')}
      </Text>
    )}
    {children}
  </div>
);

// The host's workers against its cap, the next start, and the owner's open steps or why they did not load.
const Slots = ({ board, steps }: { board: WorkBoard; steps: ReactNode }): ReactNode => (
  <Group gap="md">
    {board.slots !== null && <Text fw={600}>{text('ui.board.slots', board.slots)}</Text>}
    <Text>
      {text('ui.board.next', { next: board.next === null ? null : `${itemOf(board.next)} ${board.next.title}` })}
    </Text>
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

const Columns = ({ board, client }: { board: WorkBoard; client: Api }): ReactNode => (
  <div className="board-wrap" role="region" aria-label={text('ui.board.columns')} tabIndex={0}>
    <div className="board">
      <Lane
        column="ready"
        cards={board.ready.map((card) => <Ready key={`${String(card.position)} ${card.url}`} card={card} />)}
      >
        {board.blocked.length > 0 && (
          <Stack gap="xs">
            <Title order={3} size="h6" className="board-sub">
              {text('ui.board.blocked', { count: board.blocked.length })}
            </Title>
            <ShowAll items={board.blocked} count={FIRST}>
              {(shown) => (
                <ul className="board-cards">
                  {shown.map((card) => (
                    <Blocked key={card.url} card={card} />
                  ))}
                </ul>
              )}
            </ShowAll>
          </Stack>
        )}
      </Lane>
      <Lane
        column="progress"
        cards={board.progress.map((card) => <Progress key={card.key} card={card} client={client} />)}
      />
      <Lane column="review" cards={board.review.map((card) => <Review key={card.url} card={card} client={client} />)} />
      <Lane column="done" cards={board.done.map((card) => <Done key={card.url} card={card} />)} first={FIRST} />
    </div>
  </div>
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

// The repositories of the board's cards and the owner's steps; a machine's step names none.
const boardRefs = (board: WorkBoard, steps: Schemas['OwnerSteps']['steps']): string[] => [
  ...[...board.ready, ...board.blocked, ...board.progress, ...board.review, ...board.done].map(({ repo }) => repo),
  ...steps.flatMap(({ target }) => (target === '' ? [] : [target])),
];

// The cards in scope; a ready card keeps its position, the workers and the next start are the host's.
const scopedBoard = (board: WorkBoard, keep: (ref: string) => boolean): WorkBoard => ({
  ...board,
  ready: board.ready.filter(({ repo }) => keep(repo)),
  blocked: board.blocked.filter(({ repo }) => keep(repo)),
  progress: board.progress.filter(({ repo }) => keep(repo)),
  review: board.review.filter(({ repo }) => keep(repo)),
  done: board.done.filter(({ repo }) => keep(repo)),
});

/** Ready starts, work in progress, open and merged pull requests across the watched repositories, with the worker slots. */
export const Board = ({ client }: { client: Api }): ReactNode => {
  // Home and Health read the overview, Queue the start order: the board shares their answers.
  const overviewRead = useAnswer(['overview'], () => client.GET('/api/overview'), REFRESH_MS);
  const queueRead = useAnswer(['queue'], () => client.GET('/api/queue'), REFRESH_MS);
  const again = (): void => {
    overviewRead.again();
    queueRead.again();
  };
  // The lanes show before the owner's steps, and stay when they fail to load: `note` takes the steps' place.
  const lanes = (todo: Schemas['OwnerSteps'] | null, note: ReactNode = null): ReactNode => (
    <Shown answered={joined(overviewRead.answered, queueRead.answered)} again={again} reads="pulls">
      {({ overview, queue }) => {
        const board = workBoard(overview, queue);
        const steps = todo?.steps ?? [];
        return (
          <Scoped refs={boardRefs(board, steps)}>
            {(keep) => {
              const shown = scopedBoard(board, keep);
              return (
                <WithFindings findings={[...(todo?.findings ?? []), ...overview.findings, ...queue.findings]}>
                  <Slots
                    board={shown}
                    steps={
                      todo === null ? (
                        note
                      ) : (
                        <StepsLink count={steps.filter(({ target }) => target === '' || keep(target)).length} />
                      )
                    }
                  />
                  <Columns board={shown} client={client} />
                </WithFindings>
              );
            }}
          </Scoped>
        );
      }}
    </Shown>
  );
  return (
    <Load
      queryKey={['todo']}
      request={() => client.GET('/api/todo')}
      every={REFRESH_MS}
      pending={lanes(null)}
      failed={(alert) => lanes(null, alert)}
    >
      {(todo) => lanes(todo)}
    </Load>
  );
};
