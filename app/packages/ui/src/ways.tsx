import './inbox.css';
import { Anchor, Button, Group, Kbd, Text, VisuallyHidden } from '@mantine/core';
import { type ReactNode, useEffect, useEffectEvent, useState } from 'react';
import type { Api } from './api.ts';
import { type Attention, isWayProblem, Problems, useAttention } from './attention.tsx';
import { pressedAlone, SidePane } from './frame.tsx';
import { pageOf } from './github-page.ts';
import { useSentAnswers } from './inbox-answers.ts';
import { type Ask, arranged, picksAsk } from './inbox-asks.ts';
import { AskCard } from './inbox-card.tsx';
import { useInboxJournal } from './inbox-gates.tsx';
import { inboxRows } from './inbox-rows.ts';
import { dataOf, focusedInPlace } from './load.tsx';
import { useOverview } from './overview-read.ts';
import { text } from './message.ts';
import { isStuck, longestSilence } from './silence.ts';
import { singleKeys } from './single-keys.ts';
import { useAsks } from './use-asks.ts';
import { useStuckMinutes } from './use-stuck-minutes.ts';
import { useNow } from './when.tsx';

const WAYS = ['questions', 'approvals', 'steps', 'problems'] as const;
type Way = (typeof WAYS)[number];
const KEY: Record<Way, string> = { questions: 'q', approvals: 'n', steps: 's', problems: 'p' };

/** A card of a deck: what it asks for, or a problem's content. */
type Card = { key: string; ask: Ask } | { key: string; ask: null; body: ReactNode };

// Failed tasks and a stopped watcher as the attention list holds them, then each running job silent for too long.
const useProblemCards = (client: Api, attention: Attention): Card[] => {
  const now = useNow();
  const minutes = useStuckMinutes(client);
  const overview = dataOf(useOverview(client).answered);
  const listed = attention.listed.problems.filter(isWayProblem).map(
    (item): Card => ({
      key: `${attention.keyOf(item)} ${JSON.stringify(item.params)}`,
      ask: null,
      body: <Problems items={[item]} attention={attention} client={client} />,
    }),
  );
  const stuck = (overview?.inProgress ?? []).flatMap((job): Card[] => {
    const silence = overview === null ? null : longestSilence(overview, [job], now);
    if (!isStuck(silence, minutes) || typeof silence !== 'number') return [];
    const [number] = job.numbers;
    const name = number === undefined ? job.repo : `${job.repo}#${String(number)}`;
    return [
      {
        key: `stuck ${job.job}`,
        ask: null,
        body: (
          <>
            <Anchor href={pageOf(job.repo, number ?? null)} target="_blank" rel="noreferrer">
              {name}
            </Anchor>
            <Text size="sm">{text('ui.factory.stuck', { minutes: String(Math.floor(silence / 60_000)) })}</Text>
          </>
        ),
      },
    ];
  });
  return [...listed, ...stuck];
};

// Each way's cards, null until the reads they rest on answered.
const useDecks = (client: Api) => {
  const attention = useAttention(client, true);
  const journal = useInboxJournal(client);
  const answers = useSentAnswers();
  const rows = inboxRows(attention.listed, attention.reads);
  const dismissed = inboxRows(attention.resolved, attention.reads);
  const asked = useAsks(client, { attention, listed: rows, dismissed }, journal);
  const problems = useProblemCards(client, attention);
  const open = arranged(asked.listed).filter((ask) => !answers.isDone(ask));
  const cardsOf = (way: Exclude<Way, 'problems'>): Card[] | null =>
    asked.read ? open.filter((ask) => picksAsk(way, ask)).map((ask) => ({ key: ask.key, ask })) : null;
  const decks: Record<Way, Card[] | null> = {
    questions: cardsOf('questions'),
    approvals: cardsOf('approvals'),
    steps: cardsOf('steps'),
    problems: attention.loading ? null : problems,
  };
  const critical = asked.read ? open.filter(({ kind }) => kind === 'critical').length : null;
  return { decks, critical, attention, answers };
};

interface Opened {
  way: Way;
  at: number;
  by: 'press' | 'answer';
}

// The card's content, or why there is none.
const Face = ({
  client,
  way,
  card,
  read,
  by,
  answered,
  attention,
  answers,
}: {
  client: Api;
  way: Way;
  card: Card | undefined;
  read: boolean;
  by: Opened['by'];
  answered: () => void;
  attention: Attention;
  answers: ReturnType<typeof useSentAnswers>;
}): ReactNode => {
  if (card === undefined) {
    return (
      <Text size="sm" tabIndex={-1} ref={focusedInPlace}>
        {read ? text('ui.ways.none', { way }) : text('ui.loading')}
      </Text>
    );
  }
  if (card.ask === null) {
    return (
      <div key={card.key} tabIndex={-1} ref={focusedInPlace}>
        {card.body}
      </div>
    );
  }
  return (
    <AskCard
      client={client}
      key={card.key}
      shown={{ ask: card.ask, gone: false }}
      answers={answers}
      attention={attention}
      by={by}
      answered={answered}
    />
  );
};

// The open card of a way in the side column, with the one before and the next.
const Deck = ({
  opened,
  cards,
  show,
  close,
  ...of
}: {
  client: Api;
  opened: Opened;
  cards: Card[] | null;
  attention: Attention;
  answers: ReturnType<typeof useSentAnswers>;
  show: (next: Opened) => void;
  close: () => void;
}): ReactNode => {
  const { way, by } = opened;
  const count = cards?.length ?? 0;
  const at = Math.min(opened.at, Math.max(0, count - 1));
  const card = cards?.[at];
  const step = (by_: number): void => show({ way, by: 'press', at: (at + by_ + count) % count });
  return (
    <SidePane
      title={text('ui.ways.title', { way, at: at + 1, count })}
      onClose={close}
      foot={
        <Group gap="xs">
          <Button size="compact-sm" variant="default" disabled={count < 2} onClick={() => step(-1)}>
            {text('ui.ways.step', { to: 'before' })}
          </Button>
          <Button size="compact-sm" variant="default" disabled={count < 2} onClick={() => step(1)}>
            {text('ui.ways.step', { to: 'next' })}
          </Button>
        </Group>
      }
    >
      <Face
        {...of}
        way={way}
        card={card}
        read={cards !== null}
        by={by}
        answered={() => show({ way, at, by: 'answer' })}
      />
    </SidePane>
  );
};

// `q`, `n`, `s` and `p`, outside fields and dialogs.
const useWayKeys = (open: (way: Way) => void): void => {
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    const way = WAYS.find((one) => KEY[one] === event.key);
    if (way === undefined || !singleKeys() || !pressedAlone(event)) return;
    event.preventDefault();
    open(way);
  });
  useEffect(() => {
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
};

/**
 * What waits for the owner, as four buttons with their numbers: each, or its key, opens its first card in the side
 * column, and the key again the next one.
 */
export const Ways = ({ client }: { client: Api }): ReactNode => {
  const { decks, critical, attention, answers } = useDecks(client);
  const [opened, setOpened] = useState<Opened | null>(null);
  const openWay = (way: Way): void =>
    setOpened((now) => {
      const count = decks[way]?.length ?? 0;
      return { way, by: 'press', at: now?.way === way && count > 0 ? (now.at + 1) % count : 0 };
    });
  useWayKeys(openWay);
  return (
    <div className="ways" role="group" aria-label={text('ui.ways')}>
      {WAYS.map((way) => (
        <button
          key={way}
          type="button"
          className="way"
          data-way={way}
          data-waiting={(decks[way]?.length ?? 0) > 0}
          aria-expanded={opened?.way === way}
          aria-keyshortcuts={KEY[way]}
          onClick={() => setOpened({ way, at: 0, by: 'press' })}
        >
          <span>{text('ui.ways.name', { way })}</span> <b>{decks[way]?.length ?? '–'}</b>
          {way === 'approvals' && (
            <span className="way-critical">{text('ui.ways.critical', { count: critical ?? 0 })}</span>
          )}
          <Kbd aria-hidden>{KEY[way]}</Kbd>
        </button>
      ))}
      {/* Says each new number as a poll changes it. */}
      <VisuallyHidden aria-live="polite">
        {WAYS.map((way) => `${text('ui.ways.name', { way })} ${String(decks[way]?.length ?? '–')}`).join(', ')}
      </VisuallyHidden>
      {opened !== null && (
        <Deck
          client={client}
          opened={opened}
          cards={decks[opened.way]}
          attention={attention}
          answers={answers}
          show={setOpened}
          close={() => setOpened(null)}
        />
      )}
    </div>
  );
};
