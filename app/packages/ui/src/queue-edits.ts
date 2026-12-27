import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Api } from './api.ts';
import { inTurn } from './in-turn.ts';
import { type Received, received } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { type QueueRow, queueRows } from './queue-table.ts';
import { accepted, useRequest } from './request.ts';
import type { Said } from './said.tsx';

type Queued = components['schemas']['StartQueue'];

/** What a person does to tickets of the start order. */
export type QueueEdit = 'top' | 'bottom' | 'hold' | 'release';

// One request, and the one that takes it back.
interface Step {
  run: () => Promise<unknown>;
  back: () => Promise<unknown>;
}

const sameRef = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const cached = (queries: QueryClient): Queued | undefined =>
  queries.getQueryData<Received<Queued>>(['queue'])?.answer.data;

// The queue commands; each answer is the queue after the edit, which the page shows at once.
const useQueueCommands = (client: Api) => {
  const queries = useQueryClient();
  const keep = async (sent: Promise<Received<Queued>['answer']>): Promise<void> => {
    const answer = await sent;
    accepted(answer);
    // A read that started before the edit would answer with the queue before it.
    await queries.cancelQueries({ queryKey: ['queue'] });
    queries.setQueryData<Received<Queued>>(['queue'], received(answer));
  };
  return {
    now: () => cached(queries),
    move: (issue: string, to: 'top' | 'bottom' | number) =>
      keep(client.POST('/api/queue/move', { body: { issue, to } })),
    add: (issue: string) => keep(client.POST('/api/queue/add', { body: { issue, to: 'top' } })),
    remove: (issue: string) => keep(client.POST('/api/queue/remove', { body: { issue } })),
  };
};

// The holds set here, until the watcher's next poll writes them into the start order.
const useHolds = (client: Api) => {
  const [held, setHeld] = useState<ReadonlyMap<string, boolean>>(new Map());
  return {
    set: async (issue: string, hold: boolean): Promise<void> => {
      accepted(await client.POST('/api/watcher/hold', { body: { issue, hold } }));
      setHeld((before) => new Map(before).set(issue.toLowerCase(), hold));
    },
    /** The rows with these holds; one the start order agrees with is settled. */
    over: (rows: readonly QueueRow[]): QueueRow[] => {
      const open = new Map(
        [...held].filter(([key, hold]) => rows.some((row) => row.key === key && row.onHold !== hold)),
      );
      if (open.size !== held.size) setHeld(open);
      return rows.map((row) => {
        const hold = open.get(row.key);
        if (hold === undefined) return row;
        return Object.assign({}, row, { onHold: hold, state: hold ? 'held' : 'waiting', held: null });
      });
    },
  };
};

// The step of an edit, from the queue as it is when its turn comes; null where nothing would change.
const stepOf = (
  issue: string,
  edit: QueueEdit,
  { now, move, add, remove }: ReturnType<typeof useQueueCommands>,
  hold: ReturnType<typeof useHolds>['set'],
): Step | null => {
  if (edit === 'hold' || edit === 'release') {
    return { run: () => hold(issue, edit === 'hold'), back: () => hold(issue, edit !== 'hold') };
  }
  const queue = now()?.queue ?? [];
  const at = queue.findIndex((entry) => sameRef(entry, issue));
  if (at === -1) return { run: () => add(issue), back: () => remove(issue) };
  if (at === (edit === 'top' ? 0 : queue.length - 1)) return null;
  return { run: () => move(issue, edit), back: () => move(issue, at + 1) };
};

// What an edit of `issues` did, with the ticket's new place where the start order holds it.
const wordsOf = (issues: readonly string[], edit: QueueEdit, now: Queued | undefined): string => {
  const [issue = ''] = issues;
  if (issues.length > 1) return text('ui.queue.said-many', { count: issues.length, edit });
  if (edit === 'hold' || edit === 'release') return text('ui.queue.said-hold', { issue, edit });
  const row = now === undefined ? undefined : queueRows(now, {}, 0).find(({ key }) => sameRef(key, issue));
  return row?.place == null
    ? text('ui.queue.said-end', { issue, edit })
    : text('ui.queue.said-place', { issue, place: row.place });
};

// Runs each step after the one before, as each edit starts from the queue the last one left.
const inOrder = async <T>(items: readonly T[], run: (item: T) => Promise<unknown>): Promise<void> => {
  // oxlint-disable-next-line no-await-in-loop -- one after the other
  for (const item of items) await run(item);
};

/**
 * Edits of the start order, one after the other. A ticket that is not in the local queue yet is added to it to stand
 * first. `said` is the last edit, with its Undo, and `rows` lays the holds set here over the start order's.
 */
export const useQueueEdits = (client: Api) => {
  const commands = useQueueCommands(client);
  const holds = useHolds(client);
  const [said, setSaid] = useState<Said | null>(null);
  const say = (next: Omit<Said, 'id'>): void => setSaid((last) => ({ ...next, id: (last?.id ?? 0) + 1 }));
  const undoing = useRequest((backs: readonly Step['back'][]) =>
    inTurn('queue', () => inOrder(backs, (back) => back())),
  );
  const undo = async (backs: readonly Step['back'][]): Promise<void> => {
    const name = text('ui.queue.order');
    if (await undoing.send(backs)) say({ name, words: text('ui.settings.undone', { key: name }), undo: null });
  };
  const editing = useRequest(async ({ issues, edit }: { issues: readonly string[]; edit: QueueEdit }) => {
    const done: string[] = [];
    const backs: Step['back'][] = [];
    try {
      // The last goes first to the top, so the first of the ticked ones ends up first.
      await inTurn('queue', () =>
        inOrder(edit === 'top' ? issues.toReversed() : issues, async (issue) => {
          const step = stepOf(issue, edit, commands, holds.set);
          if (step === null) return;
          await step.run();
          done.push(issue);
          backs.unshift(step.back);
        }),
      );
    } finally {
      // Also after a refusal midway: what was done can be taken back.
      if (done.length > 0) {
        const words = wordsOf(done, edit, commands.now());
        say({ name: words, words, undo: () => void undo(backs) });
      }
    }
  });
  return {
    said,
    failed: editing.error ?? undoing.error,
    rows: holds.over,
    edit: (issues: readonly string[], edit: QueueEdit): void => {
      undoing.reset();
      setSaid(null);
      void editing.send({ issues, edit });
    },
  };
};
