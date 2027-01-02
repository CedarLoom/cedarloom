import { pressedAlone } from './typing.ts';
import './inbox.css';
import type { Finding } from '@cedarloom/core';
import { ActionIcon, Text, VisuallyHidden } from '@mantine/core';
import { ArrowDown, ArrowUp, Bell } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useState } from 'react';
import type { Api } from './api.ts';
import { type Attention, AttentionFailures, Problems, useAttention } from './attention.tsx';
import { WithFindings } from './findings.tsx';
import { SidePane } from './frame.tsx';
import { type Answers, useSentAnswers } from './inbox-answers.ts';
import { type Ask, arranged, picksAsk } from './inbox-asks.ts';
import { AskCard } from './inbox-card.tsx';
import { useInboxJournal } from './inbox-gates.tsx';
import { inboxRows } from './inbox-rows.ts';
import { type Asked, dataOf, focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { singleKeys, useSingleKeys } from './single-keys.ts';
import { type AgentStop, useAgentStop } from './stop-agent.tsx';
import { KeyTip } from './top-chip.tsx';
import { useAsks } from './use-asks.ts';

const WAYS = ['questions', 'approvals', 'steps', 'problems'] as const;
type Way = (typeof WAYS)[number];
const KEY: Record<Way, string> = { questions: 'q', approvals: 'n', steps: 's', problems: 'p' };

/** A card of a deck: what it asks for, or a problem. */
type Card = { key: string; ask: Ask } | { key: string; ask: null; item: Finding };

// The problems, as the Inbox's filter lists them.
const problemCards = (attention: Attention): Card[] =>
  attention.listed.problems.map((item) => ({
    // Without the minutes of a stuck agent, which would make it another card as they pass.
    key: `${attention.keyOf(item)} ${JSON.stringify({ ...item.params, minutes: undefined })}`,
    ask: null,
    item,
  }));

/** A way's cards, whether all the reads they rest on gave data, those reads, and what a read left out. */
interface WayDeck {
  cards: Card[];
  complete: boolean;
  reads: readonly Asked<unknown>[];
  findings: readonly Finding[];
}

const allRead = (reads: WayDeck['reads']): boolean => reads.every(({ answered }) => dataOf(answered) !== null);

// How many cards there are; null where a 0 would say that nothing waits though a read is missing or left something out.
const countOf = ({ cards, complete, findings }: WayDeck): number | null =>
  complete && (cards.length > 0 || findings.length === 0) ? cards.length : null;

const useDecks = (client: Api, answers: Answers): { decks: Record<Way, WayDeck>; attention: Attention } => {
  const attention = useAttention(client, true);
  const journal = useInboxJournal(client);
  const rows = inboxRows(attention.listed, attention.reads);
  const asked = useAsks(client, { attention, listed: rows, dismissed: [] }, journal);
  const { overview, setup, health, tasks, thresholds, choices, steps } = attention.answers;
  const open = arranged(asked.listed).filter((ask) => !answers.isDone(ask));
  // No card before all is read: a step whose question is not read yet would show as a plain step.
  const asksOf = (
    way: Way,
    reads: WayDeck['reads'],
    { needed = reads, findings = [] }: { needed?: WayDeck['reads']; findings?: WayDeck['findings'] } = {},
  ): WayDeck => {
    const complete = asked.read && allRead(reads);
    const cards =
      asked.read && allRead(needed)
        ? open.filter((ask) => picksAsk(way, ask)).map((ask) => ({ key: ask.key, ask }))
        : [];
    return { cards, complete, reads, findings };
  };
  const problemReads = [overview, setup, health, tasks, thresholds, choices];
  return {
    decks: {
      questions: asksOf('questions', [steps]),
      // The plans come with the steps, without which the gates still show.
      approvals: asksOf('approvals', [journal, steps], {
        needed: [journal],
        findings: [...journal.findings, ...asked.findings],
      }),
      steps: asksOf('steps', [steps]),
      // Each problem stands by itself, so a failed read hides none that another one shows.
      problems: { cards: problemCards(attention), complete: allRead(problemReads), reads: problemReads, findings: [] },
    },
    attention,
  };
};

// The open card, or why there is none. One a read no longer holds stays and says so, so no press meets another card.
const Face = ({
  client,
  card,
  gone,
  none,
  answered,
  attention,
  answers,
  stop,
}: {
  client: Api;
  stop: AgentStop;
  card: Card | null;
  gone: boolean;
  none: string;
  answered: (ask: Ask) => void;
  attention: Attention;
  answers: Answers;
}): ReactNode => {
  if (card === null) {
    return (
      <Text size="sm" tabIndex={-1} ref={focusedInPlace}>
        {none}
      </Text>
    );
  }
  if (card.ask === null) {
    return (
      <div key={card.key} tabIndex={-1} ref={focusedInPlace}>
        {gone ? (
          <Text size="sm">{text('ui.inbox.answer', { answer: 'gone' })}</Text>
        ) : (
          <Problems items={[card.item]} attention={attention} client={client} stop={stop} />
        )}
      </div>
    );
  }
  return (
    <AskCard
      client={client}
      // Another question of the same step is another card, which takes no press at once.
      key={`${card.key} ${card.ask.step?.question?.id ?? ''}`}
      shown={{ ask: card.ask, gone }}
      answers={answers}
      attention={attention}
      by="answer"
      answered={answered}
    />
  );
};

/** The card a deck shows, and its place among the others when it came. */
interface Shown {
  way: Way;
  card: Card | null;
  at: number;
}

// The place `by` steps from `from` among `count` cards, from the top again after the last.
const placeAfter = (from: number, by: 1 | -1, count: number): number => (((from + by) % count) + count) % count;

// The open card of `way`, by its key while reads and answers change the cards around it; `place` is -1 once it is gone.
const useShownCard = (way: Way, list: readonly Card[]) => {
  const [shown, setShown] = useState<Shown>({ way, card: null, at: 0 });
  const first = list[shown.at] ?? list[0];
  if (shown.way !== way) setShown({ way, card: null, at: 0 });
  else if (shown.card === null && first !== undefined) setShown({ ...shown, card: first });
  const place = list.findIndex(({ key }) => key === shown.card?.key);
  const others = list.length > (place === -1 ? 0 : 1);
  const step = (by: 1 | -1): void => {
    if (!others) return;
    // The place of a card that is gone is the next one's now.
    const gone = by === 1 ? shown.at - 1 : shown.at;
    const at = placeAfter(place === -1 ? gone : place, by, list.length);
    setShown({ way, card: list[at] ?? null, at });
  };
  // One who went on to another card meanwhile stays there.
  const answered = (ask: Ask): void =>
    setShown((now) => (now.card?.key === ask.key ? { ...now, card: null, at: Math.max(0, place) } : now));
  return { card: list[place] ?? shown.card, place, others, step, answered };
};

// The buttons to the card before and the next one.
const Steps = ({ others, step }: { others: boolean; step: (by: 1 | -1) => void }): ReactNode => (
  <>
    <ActionIcon
      variant="subtle"
      aria-label={text('ui.ways.step', { to: 'before' })}
      disabled={!others}
      onClick={() => step(-1)}
    >
      <ArrowUp size={16} aria-hidden />
    </ActionIcon>
    <ActionIcon
      variant="subtle"
      aria-label={text('ui.ways.step', { to: 'next' })}
      disabled={!others}
      onClick={() => step(1)}
    >
      <ArrowDown size={16} aria-hidden />
    </ActionIcon>
  </>
);

// The open card in the side column, with the one before and the next. The marks made here hold their cards until the pane
// closes, so they are the deck's own and the numbers at the top follow at once.
const Deck = ({
  client,
  way,
  answers,
  close,
}: {
  client: Api;
  way: Way;
  answers: Answers;
  close: () => void;
}): ReactNode => {
  const { decks, attention } = useDecks(client, answers);
  const stop = useAgentStop(client);
  const { cards, complete, reads, findings } = decks[way];
  const count = countOf(decks[way]);
  const { card, place, others, step, answered } = useShownCard(way, cards);
  useWayKeys((pressed) => {
    if (pressed === way) step(1);
    return pressed === way;
  });
  return (
    <>
      {stop.dialog}
      <SidePane
        title={text('ui.ways.title', { way, at: place + 1, count: place === -1 ? 0 : (count ?? 0) })}
        onClose={close}
        steps={<Steps others={others} step={step} />}
      >
        <AttentionFailures asked={reads} />
        {/* Takes the focus once a stopped agent's button is gone. */}
        <div tabIndex={-1} ref={(node) => void (stop.home.current = node)}>
          <Face
            stop={stop}
            client={client}
            card={card}
            gone={complete && place === -1}
            none={complete ? text('ui.ways.none', { way: count === null ? 'partial' : way }) : text('ui.loading')}
            answered={answered}
            attention={attention}
            answers={answers}
          />
        </div>
        {findings.length > 0 && <WithFindings findings={findings}>{null}</WithFindings>}
      </SidePane>
    </>
  );
};

// `q`, `n`, `s` and `p`, outside fields and dialogs, for the first that takes them.
const useWayKeys = (take: (way: Way) => boolean): void => {
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    const way = WAYS.find((one) => KEY[one] === event.key);
    if (way === undefined || event.defaultPrevented || !singleKeys() || !pressedAlone(event)) return;
    if (take(way)) event.preventDefault();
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
  const answers = useSentAnswers(client);
  const { decks } = useDecks(client, answers);
  const [opened, setOpened] = useState<Way | null>(null);
  const keys = useSingleKeys();
  useWayKeys((way) => {
    if (way !== opened) setOpened(way);
    return way !== opened;
  });
  const shownCount = (way: Way): string => String(countOf(decks[way]) ?? '–');
  const critical =
    countOf(decks.approvals) === null
      ? '–'
      : decks.approvals.cards.filter(({ ask }) => ask?.kind === 'critical').length;
  // A badge shows no 0; the critical ones stand in that of the approvals.
  const badge = (way: Way): string => {
    if (countOf(decks[way]) === 0) return '';
    const more = way === 'approvals' && critical !== 0 && critical !== '–';
    return more ? `${shownCount(way)}${text('ui.ways.critical', { count: critical })}` : shownCount(way);
  };
  return (
    <div className="ways" role="group" aria-label={text('ui.ways')}>
      {WAYS.map((way) => (
        <KeyTip key={way} name={text('ui.ways.name', { way })} keys={keys ? KEY[way] : null}>
          <button
            type="button"
            className="way"
            data-way={way}
            data-idle={countOf(decks[way]) === 0}
            data-waiting={decks[way].cards.length > 0}
            aria-expanded={opened === way}
            aria-keyshortcuts={keys ? KEY[way] : undefined}
            onClick={() => setOpened(opened === way ? null : way)}
          >
            {way === 'problems' && <Bell size={14} aria-hidden />}
            <span>{text('ui.ways.name', { way })}</span>{' '}
            {/* One text, so a narrower digit in the count does not move the word after it. */}
            <b data-widest={way === 'approvals' ? `000${text('ui.ways.critical', { count: '00' })}` : '000'}>
              <span>{badge(way)}</span>
            </b>
          </button>
        </KeyTip>
      ))}
      {/* Says each new number as a poll changes it. */}
      <VisuallyHidden aria-live="polite">
        {WAYS.map((way) => `${text('ui.ways.name', { way })} ${shownCount(way)}`).join(', ')}
      </VisuallyHidden>
      {opened !== null && <Deck client={client} way={opened} answers={answers} close={() => setOpened(null)} />}
    </div>
  );
};
