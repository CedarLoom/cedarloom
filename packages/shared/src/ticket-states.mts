// Where an open ticket stands, as `cedarloom tickets` lists it (packages/watcher/src/tickets.mts); a ticket is in the first that fits, by the order
// there.
export const TICKET_STATES = ['working', 'ready', 'refine', 'unmarked', 'owner', 'deferred'] as const;
export type TicketState = (typeof TICKET_STATES)[number];
