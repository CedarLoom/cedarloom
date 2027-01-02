import { Drawer, VisuallyHidden } from '@mantine/core';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { PickBox, type Picked } from './attention-marks.tsx';
import { StatusBadge } from './badge.tsx';
import { type Answers, type Given, type Shown, takes } from './inbox-answers.ts';
import { type Ask, type AskKind, arranged, inGroup } from './inbox-asks.ts';
import { Listing, TickBox } from './listing.tsx';
import { Reference } from './inbox-reference.tsx';
import { AskCard, askLabel, AskState, type CardProps } from './inbox-card.tsx';
import { useMediaQuery } from './media-query.ts';
import { text } from './message.ts';
import { useBackCloses } from './pane-back.ts';

/** An ask in the list, and the group it was first filed under, which it keeps. */
type Placed = Shown & { group: AskKind };

const pillOf = (ask: Ask) => (ask.kind === 'step' ? ask.row?.row?.pill : undefined);

// A step's state or an ask's kind in words.
const kindText = (ask: Ask): string => {
  const pill = pillOf(ask);
  return pill === undefined ? askLabel(ask) : text('ui.attention.pill', { pill: pill.replaceAll('-', '_') });
};

// A step's state or a question's kind as a badge. An approval's kind shows in the group's heading alone, so a button read
// on its own says it unseen.
const Kind = ({ ask }: { ask: Ask }): ReactNode => {
  const pill = pillOf(ask);
  if (pill === undefined && ask.kind !== 'question') return <VisuallyHidden>{kindText(ask)}</VisuallyHidden>;
  return (
    <StatusBadge kind="attention" status={pill ?? 'needs-owner'}>
      {kindText(ask)}
    </StatusBadge>
  );
};

// What an ask waits for and why, on a line of its own where there is more to see than a hidden kind.
const Why = ({ ask, titled }: { ask: Ask; titled: boolean }): ReactNode => {
  if (!titled) return ask.reason !== null && <span className="inbox-ask-line inbox-ask-why">{ask.reason}</span>;
  // An approval of no known risk says so, as its empty risk cell does not.
  const unrated = ask.gate !== null && ask.gate.risk === null;
  if ((ask.gate !== null && !unrated) || ask.kind === 'plan') return <Kind ask={ask} />;
  return (
    <span className="inbox-ask-line inbox-ask-why">
      <Kind ask={ask} />
      {unrated && <span aria-hidden>{askLabel(ask)}</span>}
      {ask.reason !== null && <span title={ask.reason}>{ask.reason}</span>}
    </span>
  );
};

// The cells of one ask: what waits, which opens its card, where, how risky and how long.
const cellsOf = ({
  current,
  open,
  ...of
}: Pick<CardProps, 'client' | 'shown' | 'answers' | 'attention'> & {
  current: boolean;
  open: () => void;
}): [string, ...ReactNode[]] => {
  const { ask } = of.shown;
  const risk = ask.gate?.risk ?? ask.step?.risk ?? null;
  // Without a title its kind stands in for it: the reference is the next cell's.
  const titled = ask.title !== ask.ref;
  return [
    ask.key,
    <button
      key="what"
      type="button"
      className="inbox-ask-open"
      data-opens
      data-ask={ask.key}
      aria-current={current ? 'true' : undefined}
      onClick={open}
    >
      <span className="inbox-ask-title">{titled ? ask.title : kindText(ask)}</span>
      {!titled && <VisuallyHidden>{ask.ref}</VisuallyHidden>}
      <Why ask={ask} titled={titled} />
      <ChevronRight className="inbox-ask-arrow" size={16} aria-hidden />
    </button>,
    ask.ref === null ? text('ui.steps.machine') : <Reference key="repo" item={ask.ref} />,
    risk === null ? null : (
      <StatusBadge key="risk" kind="risk" status={risk}>
        {text('ui.choices.risk', { risk })}
      </StatusBadge>
    ),
    <AskState key="wait" {...of} />,
  ];
};

// The heading of each group of asks.
const headingOf = (kind: AskKind): string => text('ui.inbox.group', { group: kind === 'critical' ? kind : `${kind}s` });

// The asks in the shared table, under the headings of their groups.
const AskTable = ({
  shown,
  current,
  picked,
  open,
  ...of
}: Pick<CardProps, 'client' | 'answers' | 'attention'> & {
  shown: readonly Placed[];
  current: string | null;
  picked: Picked;
  open: (key: string) => void;
}): ReactNode => {
  const byKey = new Map(shown.map((one) => [one.ask.key, one]));
  return (
    <Listing
      columns={['what', 'repo', 'risk', 'wait']}
      rows={shown.map((one) =>
        cellsOf({ ...of, shown: one, current: one.ask.key === current, open: () => open(one.ask.key) }),
      )}
      tick={(key) => {
        const row = byKey.get(key)?.ask.row;
        if (row != null) return <PickBox marks={of.attention} item={row.item} picked={picked} />;
        const ask = byKey.get(key)?.ask;
        return (
          ask !== undefined &&
          inGroup(ask) && (
            <TickBox
              name={text('ui.attention.pick', { item: ask.title })}
              ticked={picked.keys.has(key)}
              toggle={() => picked.toggle(key)}
            />
          )
        );
      }}
      group={(key) => headingOf(byKey.get(key)?.group ?? 'step')}
    />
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
const usePlaces = (asks: readonly Ask[], { sentOf }: Answers, keep: (repo: string | null) => boolean): Placed[] => {
  const [places, setPlaces] = useState(() => arranged(asks));
  const placed = new Set(places.map(({ key }) => key));
  const added = asks.filter(({ key }) => !placed.has(key));
  if (added.length > 0) setPlaces([...places, ...arranged(added)]);
  const now = new Map(asks.map((ask) => [ask.key, ask]));
  return places
    .map((place) => {
      const ask = now.get(place.key) ?? place;
      const answer = sentOf(ask);
      return { ask: answer?.state === 'done' ? answer.ask : ask, gone: !now.has(place.key), group: place.kind };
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
    onClose={useBackCloses(close, false)}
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
  const list = useRef<HTMLDivElement>(null);
  const { beside, opened, card, close, show, next } = useOpenedCard(shown, of.answers, list);
  const [said, setSaid] = useState('');
  if (shown.length === 0) return null;
  const answered = (ask: Ask, given: Given): void => {
    setSaid(text('ui.inbox.said', { title: ask.title, given }));
    next(ask);
  };
  const parts = card !== undefined && (
    <AskCard {...of} key={opened.turn} shown={card} by={opened.by} answered={answered} />
  );
  return (
    <section className="inbox-asks" aria-label={text('ui.inbox.asks')}>
      <VisuallyHidden aria-live="polite">{said}</VisuallyHidden>
      <div className="inbox-ask-list inbox-list" ref={list}>
        <AskTable {...of} shown={shown} current={opened.key} picked={picked} open={(key) => show(key, 'press')} />
      </div>
      {beside && <div className="inbox-card">{parts}</div>}
      {!beside && card !== undefined && (
        <Sheet ask={card.ask} close={close}>
          {parts}
        </Sheet>
      )}
    </section>
  );
};
