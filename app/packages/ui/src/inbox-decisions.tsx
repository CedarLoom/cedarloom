import { Drawer, VisuallyHidden } from '@mantine/core';
import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { PickBox, type Picked } from './attention-marks.tsx';
import { StatusBadge } from './badge.tsx';
import { type Answers, sentOf, type Shown, takes } from './inbox-answers.ts';
import { type Ask, arranged } from './inbox-asks.ts';
import { AskCard, askLabel, AskState, type CardProps } from './inbox-card.tsx';
import { useMediaQuery } from './media-query.ts';
import { text } from './message.ts';

// One ask in the list: the box that picks a step for the marks, then what opens its card.
const AskRow = ({
  current,
  picked,
  open,
  ...of
}: Pick<CardProps, 'client' | 'shown' | 'answers' | 'attention'> & {
  current: boolean;
  picked: Picked;
  open: () => void;
}): ReactNode => {
  const { ask } = of.shown;
  return (
    <li className="inbox-ask" data-inbox-row data-row tabIndex={-1}>
      <span className="inbox-ask-pick" data-pick>
        {ask.row !== null && <PickBox marks={of.attention} item={ask.row.item} picked={picked} />}
      </span>
      <button
        type="button"
        className="inbox-ask-open"
        data-opens
        data-ask={ask.key}
        aria-current={current ? 'true' : undefined}
        onClick={open}
      >
        <span className="inbox-ask-title">{ask.title}</span>
        <span className="inbox-ask-line inbox-ask-what">
          {ask.kind === 'step' && ask.row?.row != null ? (
            <StatusBadge kind="attention" status={ask.row.row.pill}>
              {text('ui.attention.pill', { pill: ask.row.row.pill.replaceAll('-', '_') })}
            </StatusBadge>
          ) : (
            <StatusBadge kind="attention" status="needs-owner">
              {askLabel(ask)}
            </StatusBadge>
          )}
          <span>{ask.ref ?? text('ui.steps.machine')}</span>
        </span>
        <span className="inbox-ask-line">
          <AskState {...of} />
        </span>
      </button>
    </li>
  );
};

// The width from which the card stands beside the list; below it a sheet holds it.
const BESIDE = '(min-width: 75em)';

/** Which ask's card is open, and how it came. */
interface Opened {
  key: string | null;
  by: CardProps['by'];
  /** Counts the cards shown, so each opens anew. */
  turn: number;
}

// The first ask after `key` that takes an answer, from the top again after the last.
const nextOf = (shown: readonly Shown[], key: string | null, answers: Answers): string | undefined => {
  const at = shown.findIndex(({ ask }) => ask.key === key);
  return [...shown.slice(at + 1), ...shown.slice(0, at + 1)].find((one) => one.ask.key !== key && takes(one, answers))
    ?.ask.key;
};

// The asks in the order this view showed them first: a later one follows at the end and one a read drops stays, so no row
// moves under a press; an answered one keeps the form it was answered in.
const usePlaces = (asks: readonly Ask[], { sent }: Answers, keep: (repo: string | null) => boolean): Shown[] => {
  const [places, setPlaces] = useState(() => arranged(asks));
  const placed = new Set(places.map(({ key }) => key));
  const added = asks.filter(({ key }) => !placed.has(key));
  if (added.length > 0) setPlaces([...places, ...arranged(added)]);
  const now = new Map(asks.map((ask) => [ask.key, ask]));
  return places
    .map((place) => {
      const ask = now.get(place.key) ?? place;
      const answer = sentOf(sent, ask);
      return { ask: answer?.state === 'done' ? answer.ask : ask, gone: !now.has(place.key) };
    })
    .filter(({ ask }) => keep(ask.repo));
};

// The card that is open: the first ask that takes an answer where it stands beside the list, else the one pressed.
const useOpenedCard = (shown: readonly Shown[], answers: Answers, list: RefObject<HTMLElement | null>) => {
  const beside = useMediaQuery(BESIDE);
  const [opened, setOpened] = useState<Opened>({ key: null, by: 'list', turn: 0 });
  const card = shown.find(({ ask }) => ask.key === opened.key);
  if (beside && card === undefined && shown.length > 0) {
    const key = nextOf(shown, null, answers) ?? shown[0]?.ask.key ?? null;
    setOpened({ key, by: 'list', turn: opened.turn + 1 });
  }
  // The row whose card is open now, also for an answer that arrives later.
  const currentRow = (): HTMLElement | null | undefined =>
    list.current?.querySelector<HTMLElement>('[data-ask][aria-current="true"]');
  const close = (): void => {
    const row = currentRow();
    setOpened((now) => ({ ...now, key: null }));
    row?.focus();
  };
  const show = (key: string, by: Opened['by']): void => setOpened((now) => ({ key, by, turn: now.turn + 1 }));
  const next = (ask: Ask): void => {
    // One who went on to another card meanwhile stays there.
    if (currentRow()?.dataset['ask'] !== ask.key) return;
    if (beside) show(nextOf(shown, ask.key, answers) ?? ask.key, 'answer');
    else close();
  };
  // A window made narrow opens no sheet over the page by itself.
  return { beside, opened, card: beside || opened.by === 'press' ? card : undefined, close, show, next };
};

// The sheet that holds the card of `ask` on a narrow window, inside the shell so its styles hold.
const Sheet = ({ ask, close, children }: { ask: Ask; close: () => void; children: ReactNode }): ReactNode => (
  <Drawer
    opened
    onClose={close}
    position="right"
    size="md"
    withinPortal={false}
    returnFocus={false}
    title={askLabel(ask)}
    closeButtonProps={{ 'aria-label': text('ui.inbox.close') }}
    className="inbox-sheet"
  >
    {children}
  </Drawer>
);

/**
 * What waits for the owner's answer, as a list with one card beside it, on a narrow window in a sheet. An answer opens the
 * next card, which takes no press for half a second; `asks` are those the filter shows once the reads they rest on answered.
 */
export const InboxDecisions = ({
  asks,
  keep,
  picked,
  ...of
}: Pick<CardProps, 'client' | 'answers' | 'attention'> & {
  asks: readonly Ask[];
  keep: (repo: string | null) => boolean;
  picked: Picked;
}): ReactNode => {
  const shown = usePlaces(asks, of.answers, keep);
  const list = useRef<HTMLUListElement>(null);
  const { beside, opened, card, close, show, next } = useOpenedCard(shown, of.answers, list);
  const [said, setSaid] = useState('');
  if (shown.length === 0) return null;
  const answered = (ask: Ask): void => {
    setSaid(text('ui.inbox.said', { title: ask.title }));
    next(ask);
  };
  const parts = card !== undefined && (
    <AskCard {...of} key={opened.turn} shown={card} by={opened.by} answered={answered} />
  );
  return (
    <section className="inbox-asks" aria-label={text('ui.inbox.asks')}>
      <VisuallyHidden aria-live="polite">{said}</VisuallyHidden>
      <ul className="inbox-ask-list" ref={list}>
        {shown.map((one) => (
          <AskRow
            {...of}
            key={one.ask.key}
            shown={one}
            current={one.ask.key === opened.key}
            picked={picked}
            open={() => show(one.ask.key, 'press')}
          />
        ))}
      </ul>
      {beside && <div className="inbox-card">{parts}</div>}
      {!beside && card !== undefined && (
        <Sheet ask={card.ask} close={close}>
          {parts}
        </Sheet>
      )}
    </section>
  );
};
