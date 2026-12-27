import { IssueRef, type TicketState } from '@cedarloom/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Api } from './api.ts';
import { drain, inOrder, inTurn } from './in-turn.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import type { Said } from './said.tsx';

export type Ticket = components['schemas']['TicketList']['tickets'][number];
export const TICKET_ACTIONS = ['refine', 'ready', 'hold', 'release'] as const;
export type TicketAction = (typeof TICKET_ACTIONS)[number];

export const refOf = ({ repo, number }: Ticket): string => `${repo}#${String(number)}`;

// An outside tracker's ticket has no reference the commands take.
export const actionable = (ticket: Ticket): boolean => IssueRef.safeParse(refOf(ticket)).success;

const STATES: Record<'refine' | 'ready', readonly TicketState[]> = {
  refine: ['refine', 'unmarked', 'ready', 'deferred'],
  ready: ['refine', 'unmarked', 'deferred'],
};

/** Whether a ticket takes an action. */
export const takes = (ticket: Ticket, action: TicketAction): boolean => {
  if (!actionable(ticket)) return false;
  if (action === 'hold') return !ticket.held;
  if (action === 'release') return ticket.held;
  return STATES[action].includes(ticket.state);
};

// Takes one change back.
type Back = () => Promise<unknown>;

// Makes one change and answers how to take it back; null where nothing changed.
const step = async (client: Api, issue: string, action: TicketAction): Promise<Back | null> => {
  if (action === 'hold' || action === 'release') {
    const hold = async (on: boolean) => accepted(await client.POST('/api/watcher/hold', { body: { issue, hold: on } }));
    const { changed } = await hold(action === 'hold');
    if (!changed) return null;
    return () => hold(action !== 'hold');
  }
  const body = { issue, refine: action === 'refine' };
  const { added } = accepted(await client.POST('/api/tickets/ready', { body }));
  if (added.length === 0) return null;
  return async () => accepted(await client.POST('/api/tickets/unready', { body: { issue, labels: added } }));
};

/** The actions on tickets, one request at a time. `said` is the last one, with its Undo. */
export const useTicketActions = (client: Api) => {
  const queries = useQueryClient();
  const [said, setSaid] = useState<Said | null>(null);
  const say = (next: Omit<Said, 'id'>): void => setSaid((last) => ({ ...next, id: (last?.id ?? 0) + 1 }));
  // The next action waits for the list as the change left it; that read takes seconds, so what was done or refused shows before it.
  const [rereads, setRereads] = useState(0);
  const reread = (): void => {
    setRereads((running) => running + 1);
    void queries.invalidateQueries({ queryKey: ['tickets'] }).then(() => setRereads((running) => running - 1));
  };
  const undoing = useRequest(async (backs: Back[]) => {
    try {
      // A second press waits for the first, then finds only the steps that one left.
      await inTurn('tickets', () => drain(backs));
      const name = text('ui.tickets.tab');
      say({ name, words: text('ui.settings.undone', { key: name }), undo: null });
    } finally {
      reread();
    }
  });
  const acting = useRequest(async ({ issues, action }: { issues: readonly string[]; action: TicketAction }) => {
    const done: string[] = [];
    const backs: Back[] = [];
    try {
      await inOrder(issues, async (issue) => {
        const back = await step(client, issue, action);
        if (back === null) return;
        done.push(issue);
        backs.unshift(back);
      });
      if (done.length === 0) say({ name: text('ui.tickets.tab'), words: text('ui.tickets.nothing'), undo: null });
    } finally {
      reread();
      // Also after a refusal midway: what was done can be taken back.
      if (done.length > 0) {
        const words = text('ui.tickets.said', { count: done.length, issue: done[0] ?? '', action });
        say({ name: words, words, undo: () => void undoing.send(backs) });
      }
    }
  });
  return {
    said,
    // An Undo leaves the refusal of the action it takes back behind.
    failed: undoing.submittedAt > 0 ? undoing.error : acting.error,
    sending: acting.sending || undoing.sending || rereads > 0,
    act: (issues: readonly string[], action: TicketAction): void => {
      undoing.reset();
      setSaid(null);
      void acting.send({ issues, action });
    },
  };
};
