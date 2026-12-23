import {
  type AttentionMarks,
  type Entry,
  type EntryState,
  entryState,
  type Finding,
  type MarkAction,
  markArgument,
} from '@cedarloom/core';
import { Button, Checkbox, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { dataOf, Failed, failureOf, Pending, refusalText, type Renewed, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Refused, useRequest } from './request.ts';

// Marks change from the app, the CLI and the Orca panel alike; a minute keeps a view current.
const REFRESH_MS = 60_000;

/** The owner's marks from `cedarloom attention list --json`, read again every minute. */
export const useMarksAnswer = (client: Api): Renewed<AttentionMarks> =>
  useAnswer(['attention'], () => client.GET('/api/attention'), REFRESH_MS);

/**
 * How a view marks its items (docs/decisions/0021-attention-states.md): each item's state, key and name, whether
 * resolving it approves it, whether it was marked in this view, and the mark.
 */
export interface Marks<T> {
  stateOf: (item: T) => EntryState;
  keyOf: (item: T) => string;
  nameOf: (item: T) => string;
  approves: (item: T) => boolean;
  /** Whether the item was marked in this view, which keeps its slot until the view opens again. */
  holds: (item: T) => boolean;
  /** Whether the view resolves its items through these marks; else they resolve elsewhere, as proposals do. */
  resolves: boolean;
  /** Whether a marked item can be restored here. */
  restores: (item: T) => boolean;
  /** Marks items seen or resolved, or restores them; the refusal's text, else null. */
  mark: (items: readonly T[], action: MarkAction) => Promise<string | null>;
}

const STATE_AFTER: Record<MarkAction, EntryState> = { seen: 'seen', resolve: 'resolved', restore: 'new' };

// The most ids one `cedarloom attention` call takes.
const MAX_IDS = 500;

/** An item marked in this view: its state since, and the entries the mark sent, which a refresh may no longer give. */
export interface Held<T> {
  item: T;
  state: EntryState;
  entries: readonly Entry[];
}

/** The items marked in this view, by key, and the mark that sends an item's entries and holds it. */
export const useHeld = <T,>(
  client: Api,
  keyOf: (item: T) => string,
  entriesOf: (item: T) => readonly Entry[],
): { held: ReadonlyMap<string, Held<T>>; mark: Marks<T>['mark'] } => {
  const queries = useQueryClient();
  const [held, setHeld] = useState<ReadonlyMap<string, Held<T>>>(new Map());
  // Restore sends what the item's mark sent; another mark adds what it counts since, as a choices row's new choices.
  const entriesFor = (item: T, action: MarkAction): readonly Entry[] => {
    const sent = held.get(keyOf(item))?.entries ?? [];
    return action === 'restore' && sent.length > 0
      ? sent
      : [...new Map([...sent, ...entriesOf(item)].map((entry) => [entry.id, entry])).values()];
  };
  const mark = async (picked: readonly T[], action: MarkAction): Promise<string | null> => {
    const sent = picked.map((item) => ({ item, entries: entriesFor(item, action) }));
    const ids = sent.flatMap(({ entries }) =>
      entries.map((entry) => (action === 'restore' ? entry.id : markArgument(entry))),
    );
    const parts = Array.from({ length: Math.ceil(ids.length / MAX_IDS) }, (_, n) =>
      ids.slice(n * MAX_IDS, (n + 1) * MAX_IDS),
    );
    const answers = await Promise.all(
      parts.map((part) => client.POST('/api/attention', { body: { action, ids: part } })),
    );
    await queries.invalidateQueries({ queryKey: ['attention'] });
    const refused = answers.find(({ response }) => !response.ok);
    if (refused !== undefined) return refusalText(refused.error);
    const state = STATE_AFTER[action];
    // From the latest holds, so two marks in flight both keep theirs.
    setHeld(
      (before) =>
        new Map([...before, ...sent.map(({ item, entries }) => [keyOf(item), { item, state, entries }] as const)]),
    );
    return null;
  };
  return { held, mark };
};

/** Marks for items that each stand for one entry, as the Kaizen tabs list them, over the owner's `marks`. */
export const useEntryMarks = <T,>(
  client: Api,
  marks: AttentionMarks['marks'] | null,
  of: { entryOf: (item: T) => Entry; nameOf: (item: T) => string; approves: boolean },
): Marks<T> => {
  const keyOf = (item: T): string => of.entryOf(item).id;
  const { held, mark } = useHeld(client, keyOf, (item) => [of.entryOf(item)]);
  return {
    stateOf: (item) => held.get(keyOf(item))?.state ?? entryState(of.entryOf(item), marks),
    keyOf,
    nameOf: of.nameOf,
    approves: () => of.approves,
    holds: (item) => held.has(keyOf(item)),
    resolves: true,
    restores: () => true,
    mark,
  };
};

/** The entries picked for a bulk action, by their keys. */
export interface Picked {
  keys: ReadonlySet<string>;
  toggle: (key: string) => void;
}

/** A pick of entries for a bulk action, empty after `clear`. */
export const usePicked = (): Picked & { clear: () => void } => {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  return {
    keys,
    toggle: (key) => setKeys(keys.has(key) ? new Set([...keys].filter((k) => k !== key)) : new Set([...keys, key])),
    clear: () => setKeys(new Set()),
  };
};

/** The box that picks an item for a bulk action. */
export const PickBox = <T,>({ marks, item, picked }: { marks: Marks<T>; item: T; picked: Picked }): ReactNode => {
  const key = marks.keyOf(item);
  return (
    <Checkbox
      size="xs"
      aria-label={text('ui.attention.pick', { item: marks.nameOf(item) })}
      checked={picked.keys.has(key)}
      onChange={() => picked.toggle(key)}
    />
  );
};

// A mark being sent, its refusal's text, and the send, which says whether it took.
const useSend = <T,>(
  marks: Marks<T>,
): {
  sending: MarkAction | null;
  failed: string | null;
  send: (action: MarkAction, items: readonly T[]) => Promise<boolean>;
} => {
  const request = useRequest(async ({ action, items }: { action: MarkAction; items: readonly T[] }) => {
    const refused = await marks.mark(items, action);
    if (refused !== null) throw new Refused(refused);
  });
  return {
    sending: request.sending ? (request.variables?.action ?? null) : null,
    failed: request.error,
    send: (action, items) => request.send({ action, items }),
  };
};

// A slot's control, kept in place while hidden so a mark never moves what follows it.
const shownIf = (shows: boolean): { style: { visibility: 'hidden' } } | undefined =>
  shows ? undefined : { style: { visibility: 'hidden' } };

/**
 * An item's marks, in slots that keep their width in every state: Mark seen or the state's name, Dismiss or Approve
 * while new or, where the view `lists` seen items, seen, and Restore once marked.
 */
export const MarkButtons = <T,>({ marks, item, lists }: { marks: Marks<T>; item: T; lists: boolean }): ReactNode => {
  const { sending, failed, send } = useSend(marks);
  const state = marks.stateOf(item);
  const approve = marks.approves(item);
  const button = (action: MarkAction, label: string, shows: boolean): ReactNode => (
    <Button
      size="compact-xs"
      variant="default"
      loading={sending === action}
      disabled={sending !== null && sending !== action}
      onClick={() => void send(action, [item])}
      {...shownIf(shows)}
    >
      {label}
    </Button>
  );
  return (
    <>
      <span className="attention-marks">
        <span className="attention-mark-slot">
          {button('seen', text('ui.attention.mark-seen'), state === 'new')}
          <Text size="xs" c="dimmed" {...shownIf(state !== 'new')}>
            {text('ui.attention.marked', { state: state === 'resolved' && approve ? 'approved' : state })}
          </Text>
        </span>
        {marks.resolves &&
          button(
            'resolve',
            text('ui.attention.resolve', { approve: String(approve) }),
            state === 'new' || (state === 'seen' && lists),
          )}
        {button('restore', text('ui.attention.restore'), state !== 'new' && marks.restores(item))}
      </span>
      {failed !== null && <Failed message={failed} focus={false} />}
    </>
  );
};

// The picked items; in a view of resolved items, one restored on its own since it was picked is left out.
const pickedOf = <T,>(marks: Marks<T>, items: readonly T[], picked: Picked, resolved: boolean): T[] =>
  items.filter((item) => picked.keys.has(marks.keyOf(item)) && (!resolved || marks.stateOf(item) !== 'new'));

/**
 * The bulk marks over the `items` a view shows, on a line that stays while nothing applies: Mark all seen and Dismiss
 * or Approve selected, or in a view of resolved items Restore selected; then the line's `children`.
 */
export const BulkMarks = <T,>({
  marks,
  items,
  picked,
  approves,
  resolved,
  children,
}: {
  marks: Marks<T>;
  items: readonly T[];
  picked: Picked & { clear: () => void };
  approves: boolean;
  resolved: boolean;
  children?: ReactNode;
}): ReactNode => {
  const { sending, failed, send } = useSend(marks);
  const chosen = pickedOf(marks, items, picked, resolved);
  const button = (action: MarkAction, label: string, marked: readonly T[]): ReactNode => (
    <Button
      size="compact-sm"
      variant="default"
      loading={sending === action}
      disabled={marked.length === 0 || (sending !== null && sending !== action)}
      onClick={() => void send(action, marked).then((took) => took && picked.clear())}
    >
      {label}
    </Button>
  );
  const count = String(chosen.length);
  return (
    <div className="attention-bulk">
      {resolved ? (
        button('restore', text('ui.attention.restore-picked', { count }), chosen)
      ) : (
        <>
          {button(
            'seen',
            text('ui.attention.all-seen'),
            items.filter((item) => marks.stateOf(item) === 'new'),
          )}
          {marks.resolves &&
            button('resolve', text('ui.attention.resolve-picked', { count, approve: String(approves) }), chosen)}
        </>
      )}
      {children}
      {failed !== null && <Failed message={failed} focus={false} />}
    </div>
  );
};

/**
 * A Kaizen list with its marks: the bulk line with Show resolved (n), then the list of the items it shows, the resolved
 * ones only where asked, each kept in its slot once marked in this view.
 */
export const MarkedList = <T,>({
  marks,
  items,
  approves,
  children,
}: {
  marks: Marks<T>;
  items: readonly T[];
  approves: boolean;
  children: (shown: readonly T[], picked: Picked) => ReactNode;
}): ReactNode => {
  const picked = usePicked();
  const [resolved, setResolved] = useState(false);
  const shown = items.filter((item) => resolved || marks.holds(item) || marks.stateOf(item) !== 'resolved');
  const count = items.filter((item) => marks.stateOf(item) === 'resolved').length;
  return (
    <Stack gap="sm">
      <BulkMarks marks={marks} items={shown} picked={picked} approves={approves} resolved={false}>
        <Checkbox
          size="sm"
          label={text('ui.attention.show-resolved', { count: String(count) })}
          checked={resolved}
          onChange={() => setResolved(!resolved)}
        />
      </BulkMarks>
      {children(shown, picked)}
    </Stack>
  );
};

/**
 * The owner's marks for a Kaizen list: the loader until they answer, then the list over them, or over none, each entry
 * new, under why they could not be read.
 */
export const WithMarks = ({
  client,
  children,
}: {
  client: Api;
  children: (marks: AttentionMarks['marks'] | null) => ReactNode;
}): ReactNode => {
  const { answered, again } = useMarksAnswer(client);
  if (answered === null) return <Pending reads={undefined} />;
  const failed = failureOf(answered);
  return (
    <Stack gap="sm">
      {failed !== null && <Failed message={failed} focus={false} again={again} />}
      {children(dataOf(answered)?.marks ?? null)}
    </Stack>
  );
};

/** Whether resolving an attention item approves it: the rows that count choices made for the owner. */
export const approvesItem = ({ code }: Finding): boolean =>
  code === 'attention.choices-critical' || code === 'attention.choices-made';
