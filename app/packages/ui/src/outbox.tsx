import './outbox.css';
import { Button, Text, VisuallyHidden } from '@mantine/core';
import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { InUndo, SidePane } from './frame.tsx';
import { type HeldAnswer, refusedText, unusedText, useHeldAnswers } from './held-answers.ts';
import { Failed, focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { RefusedWhy } from './refused-why.tsx';
import { useRequest } from './request.ts';

// How soon a list with an answer on its way is read again.
const SENDING_MS = 500;
// How often what is kept here is tried again where the app answered but did not take it.
const AGAIN_MS = 30_000;

const idsOf = (list: readonly HeldAnswer[]): string[] => list.map(({ id }) => id);

// Whole seconds until `at`.
const secondsTo = (at: number): number => Math.max(0, Math.ceil((at - Date.now()) / 1000));

// Draws again every second while something counts down.
const useSeconds = (counts: boolean): void => {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!counts) return undefined;
    const timer = setInterval(() => tick(), 1000);
    return () => clearInterval(timer);
  }, [counts]);
};

// Reads the list again as its first answer leaves and while one is on its way, and what an answer changed once it ended.
const useFollowed = ({ list, arrived, refresh }: ReturnType<typeof useHeldAnswers>): void => {
  const queries = useQueryClient();
  const sending = list.some(({ state }) => state === 'sending');
  const first = Math.min(...list.filter(({ state }) => state === 'held').map(({ leavesInMs }) => leavesInMs));
  useEffect(() => {
    if (!sending && first === Number.POSITIVE_INFINITY) return undefined;
    const due = sending ? 0 : arrived + first - Date.now();
    const timer = setTimeout(refresh, Math.max(SENDING_MS, due));
    return () => clearTimeout(timer);
  }, [arrived, first, refresh, sending]);
  const ended = list
    .filter(({ state }) => state === 'done' || state === 'failed')
    .map(({ id, press }) => `${id} ${String(press)}`)
    .join();
  useEffect(() => {
    if (ended === '') return;
    void queries.invalidateQueries({ queryKey: ['journal'] });
    void queries.invalidateQueries({ queryKey: ['todo'] });
  }, [ended, queries]);
};

// Sends what this browser keeps once the app answers, and again while some is left; says why the app did not take it.
const useSendKept = ({ list, sendKept }: ReturnType<typeof useHeldAnswers>, client: Api | null, lost: boolean) => {
  const { error, send } = useRequest(sendKept);
  const again = useEffectEvent(() => void send());
  const kept = list
    .filter(({ state }) => state === 'kept')
    .map(({ id, press }) => `${id} ${String(press)}`)
    .join();
  useEffect(() => {
    if (kept === '' || client === null || lost) return undefined;
    again();
    const timer = setInterval(() => again(), AGAIN_MS);
    return () => clearInterval(timer);
  }, [client, kept, lost]);
  const queries = useQueryClient();
  const unused = list.filter((one) => unusedText(one) !== null).length;
  // The views may still show what the answer was not used for.
  useEffect(() => {
    if (unused === 0) return;
    void queries.invalidateQueries({ queryKey: ['journal'] });
    void queries.invalidateQueries({ queryKey: ['todo'] });
  }, [queries, unused]);
  return kept === '' ? null : error;
};

// What the owner answered, in a word.
const wordOf = ({ answer }: HeldAnswer): string => {
  if (answer.kind === 'gate') return text('ui.gates.decided', { decision: answer.decision });
  return answer.kind === 'question'
    ? text('ui.outbox.answered', { letter: answer.letter })
    : text('ui.inbox.answer', { answer: answer.choice });
};

// Whether two reads name an answer to the same ask, also as it moves from this browser to the server.
const sameAs =
  (one: HeldAnswer) =>
  (other: HeldAnswer): boolean =>
    other.id === one.id;

// Whether an answer can be taken back: one kept here at any time, one the server holds only while it answers.
const goesBack =
  (lost: boolean) =>
  ({ state }: HeldAnswer): boolean =>
    state === 'kept' || (state === 'held' && !lost);

type Act = 'back' | 'send';

// Undo while an answer can be taken back, Dismiss once it did not count.
const RowButton = ({
  title,
  failed,
  off,
  drop,
}: {
  title: string;
  failed: boolean;
  off: boolean;
  drop: () => void;
}): ReactNode => (
  <Button
    size="compact-sm"
    variant="default"
    aria-label={
      failed
        ? `${text('ui.attention.resolve', { approve: 'false' })}: ${title}`
        : text('ui.settings.undo', { key: title })
    }
    disabled={off}
    onClick={drop}
  >
    {failed ? text('ui.attention.resolve', { approve: 'false' }) : text('ui.settings.undo', { key: 'none' })}
  </Button>
);

// One answer of the pane: its title, where it stands `now`, which no read holds once it was taken back, and its button.
const Row = ({
  one,
  now,
  arrived,
  lost,
  drop,
}: {
  one: HeldAnswer;
  now: HeldAnswer | undefined;
  arrived: number;
  lost: boolean;
  drop: () => void;
}): ReactNode => {
  const { state, leavesInMs } = now ?? { state: 'back', leavesInMs: 0 };
  const why = now === undefined ? null : refusedText(now);
  return (
    <li>
      <span>{one.answer.title}</span>
      <div>
        <Text size="sm" c={why !== null ? 'var(--cl-danger-text)' : 'dimmed'}>
          {`${wordOf(now ?? one)} · ${text('ui.outbox.row', { state, seconds: String(secondsTo(arrived + leavesInMs)) })}`}
        </Text>
        <RowButton
          title={one.answer.title}
          failed={why !== null}
          off={why === null && !(now !== undefined && goesBack(lost)(now))}
          drop={drop}
        />
      </div>
      {why !== null && (
        <Text size="sm" component="div" className="failed">
          <RefusedWhy refusal={now?.refusal} said={why} />
        </Text>
      )}
    </li>
  );
};

// The rows of the pane: what is held or was refused. One stays as its answer leaves, so none moves under a press; one
// taken back goes once no read holds it.
const useRowsHeld = (list: readonly HeldAnswer[]) => {
  const [rows, setRows] = useState<readonly HeldAnswer[]>([]);
  const [left, setLeft] = useState<readonly HeldAnswer[]>([]);
  const added = list.filter((one) => one.state !== 'done' && !rows.some(sameAs(one)));
  if (added.length > 0) setRows([...rows, ...added]);
  return {
    rows: rows.filter((row) => !left.includes(row) || list.some(sameAs(row))),
    leave: (one: HeldAnswer): void => setLeft([...left, one]),
  };
};

// The answers of the pane, or that everything is sent.
const Rows = ({
  held: { list, arrived },
  lost,
  back,
}: Pick<PaneProps, 'held' | 'lost'> & { back: (id: string) => void }): ReactNode => {
  const { rows, leave } = useRowsHeld(list);
  return (
    <>
      <ul className="outbox-rows">
        {rows.map((one) => (
          <Row
            key={one.id}
            one={one}
            now={list.find(sameAs(one))}
            arrived={arrived}
            lost={lost}
            drop={() => {
              leave(one);
              back(one.id);
            }}
          />
        ))}
      </ul>
      {rows.length === 0 && <Text size="sm">{text('ui.status.sent', { count: 0 })}</Text>}
    </>
  );
};

interface PaneProps {
  held: ReturnType<typeof useHeldAnswers>;
  /** Whether the app does not answer. */
  lost: boolean;
  change: (act: Act, ids: string[]) => void;
  failed: string | null;
  close: () => void;
}

// "Not sent yet": what is held, counted down, what is kept here without a connection, and what did not count.
const Pane = ({ held, lost, change, failed, close }: PaneProps): ReactNode => {
  const about = useRef<HTMLParagraphElement>(null);
  // A ref callback, not an effect: the pane's portal mounts after this component's effects ran.
  const takeFocus = useCallback((node: HTMLParagraphElement | null): void => {
    about.current = node;
    focusedInPlace(node);
  }, []);
  const { list } = held;
  const able = {
    back: idsOf(list.filter(goesBack(lost))),
    send: lost ? [] : idsOf(list.filter(({ state }) => state === 'held')),
  };
  // The pressed button may go or switch off, so the text above takes its focus.
  const press = (act: Act, ids: string[]): void => {
    focusedInPlace(about.current);
    change(act, ids);
  };
  const all = (act: Act): ReactNode => (
    <Button size="xs" variant="default" disabled={able[act].length === 0} onClick={() => press(act, able[act])}>
      {text('ui.outbox.all', { act })}
    </Button>
  );
  return (
    <SidePane
      title={text('ui.outbox')}
      onClose={close}
      foot={
        <>
          {all('back')}
          {all('send')}
        </>
      }
    >
      <Text size="sm" tabIndex={-1} ref={takeFocus} className="outbox-about">
        {text('ui.outbox.about', { lost: String(lost) })}
      </Text>
      {failed !== null && <Failed message={failed} focus={false} />}
      <Rows held={held} lost={lost} back={(id) => press('back', [id])} />
    </SidePane>
  );
};

// What the status line says: what is kept here, that nothing can be sent, what leaves next and when, what is on its way,
// or what did not count.
const wordsOf = (
  { list, arrived }: ReturnType<typeof useHeldAnswers>,
  { lost, changes }: { lost: boolean; changes: number },
): string => {
  const kept = list.filter(({ state }) => state === 'kept').length;
  if (kept > 0) return text('ui.outbox.words', { state: 'kept', count: kept, seconds: '' });
  if (lost) return text('ui.status.lost');
  const waiting = list.filter(({ state }) => state === 'held');
  const seconds = secondsTo(arrived + Math.min(...waiting.map(({ leavesInMs }) => leavesInMs)));
  if (waiting.length > 0 && seconds > 0)
    return text('ui.outbox.words', { state: 'held', count: waiting.length, seconds: String(seconds) });
  const sending = waiting.length + changes + list.filter(({ state }) => state === 'sending').length;
  const failed = list.filter((one) => refusedText(one) !== null).length;
  return sending === 0 && failed > 0
    ? text('ui.outbox.words', { state: 'failed', count: failed, seconds: '' })
    : text('ui.status.sent', { count: sending });
};

// Undo of the last press that gave an answer, a whole group at once; `leave` takes the focus the button had.
const LastUndo = ({
  waiting,
  undo,
  leave,
}: {
  waiting: readonly HeldAnswer[];
  undo: (ids: string[]) => void;
  leave: () => void;
}): ReactNode => {
  const last = Math.max(...waiting.map(({ press }) => press));
  const ones = waiting.filter(({ press }) => press === last);
  const [one] = ones;
  if (one === undefined) return null;
  const key = ones.length === 1 ? one.answer.title : text('ui.outbox.count', { count: ones.length });
  return (
    // A new place for each press, so the last one stands last and takes the key.
    <InUndo key={last}>
      <Button
        size="compact-sm"
        variant="default"
        aria-label={text('ui.settings.undo', { key })}
        onClick={({ currentTarget }) => {
          if (document.activeElement === currentTarget) leave();
          undo(idsOf(ones));
        }}
      >
        {text('ui.settings.undo', { key: 'none' })}
      </Button>
    </InUndo>
  );
};

/**
 * The end of the status line: what is not sent yet, counted down, which opens the list of it, and the Undo of the last
 * press. Before a session opens, `client` null, it shows what this browser keeps.
 */
export const Outbox = ({ client, lost }: { client: Api | null; lost: boolean }): ReactNode => {
  const held = useHeldAnswers(client);
  const [open, setOpen] = useState(false);
  const words = useRef<HTMLButtonElement>(null);
  const changes = useIsMutating();
  useFollowed(held);
  const untaken = useSendKept(held, client, lost);
  const waiting = held.list.filter(goesBack(lost));
  useSeconds(held.list.some(({ state }) => state === 'held'));
  const changing = useRequest(async ({ act, ids }: { act: Act; ids: string[] }) => {
    const after = await (act === 'back' ? held.takeBack : held.sendNow)(ids);
    if (act === 'send') return 'sent';
    // One that left before the press reached the server stays in the list.
    return after.some(({ id }) => ids.includes(id)) ? 'late' : 'back';
  });
  const change = (act: Act, ids: string[]): void => void changing.send({ act, ids });
  const failed = held.list.filter((one) => unusedText(one) !== null).length;
  const said = [
    failed === 0 ? [] : text('ui.outbox.words', { state: 'failed', count: failed, seconds: '' }),
    changing.data === undefined ? [] : text('ui.outbox.said', { state: changing.data }),
  ]
    .flat()
    .join('. ');
  return (
    <>
      <button ref={words} type="button" className="sent" aria-expanded={open} onClick={() => setOpen(!open)}>
        {wordsOf(held, { lost, changes })}
      </button>
      {/* Not the countdown, which would speak every second. */}
      <VisuallyHidden aria-live="polite">{lost ? text('ui.status.lost') : (changing.error ?? said)}</VisuallyHidden>
      <LastUndo waiting={waiting} undo={(ids) => change('back', ids)} leave={() => words.current?.focus()} />
      {open && (
        <Pane
          held={held}
          lost={lost || client === null}
          change={change}
          failed={changing.error ?? untaken}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
};
