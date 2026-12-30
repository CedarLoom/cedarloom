import './queue.css';
import './tickets.css';
import { TICKET_STATES, type TicketState } from '@cedarloom/core';
import { Anchor, Group, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { blockerOf } from './project-matrix.ts';
import { FilterChips } from './filter-chips.tsx';
import { WithFindings } from './findings.tsx';
import { SidePane } from './frame.tsx';
import { shortRepoOf, useLinks } from './github-page.ts';
import { IdeaForm } from './idea-form.tsx';
import { PageLink } from './page-link.tsx';
import { Listing, ListingSkeleton } from './listing.tsx';
import { focusedInPlace, Load } from './load.tsx';
import { LockedButton } from './locked-button.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Scoped } from './repo-scope.tsx';
import { SaidLine } from './said.tsx';
import {
  actionable,
  refOf,
  takes,
  type Ticket,
  TICKET_ACTIONS,
  type TicketAction,
  useTicketActions,
} from './ticket-actions.ts';
import type { WatchedRepos } from './watched-repos.ts';

type Listed = components['schemas']['TicketList'];

const COLUMNS = ['title', 'state', 'priority', 'risk', 'reason'] as const;
const CHIPS = ['all', ...TICKET_STATES] as const;

type Act = (issues: readonly string[], action: TicketAction) => void;

// The actions on `tickets`: each goes to those of them that take it.
const Actions = ({
  tickets,
  name,
  sending,
  act,
}: {
  tickets: readonly Ticket[];
  name?: string;
  sending: boolean;
  act: Act;
}): ReactNode =>
  TICKET_ACTIONS.map((action) => {
    const issues = tickets.filter((ticket) => takes(ticket, action)).map(refOf);
    return (
      <LockedButton
        key={action}
        label={text('ui.tickets.action', { action })}
        name={name}
        off={sending || issues.length === 0}
        act={() => act(issues, action)}
      />
    );
  });

const Risk = ({ risk }: { risk: Ticket['risk'] }): ReactNode =>
  risk !== null && (
    <StatusBadge kind="risk" status={risk}>
      {text('ui.choices.risk', { risk })}
    </StatusBadge>
  );

// The issue's own text and blockers, read as it opens.
const Body = ({ client, issue }: { client: Api; issue: string }): ReactNode => {
  const links = useLinks();
  return (
    <Load
      queryKey={['ticket', issue]}
      request={() => client.GET('/api/tickets/view', { params: { query: { issue } } })}
    >
      {({ body, blockers }) => (
        <Stack gap="sm">
          {blockers
            .filter(({ state }) => state.toUpperCase() === 'OPEN')
            .map(({ repo, number }) => blockerOf(links, repo, `${repo}#${String(number)}`))
            .map(({ ref, url }) => (
              <PageLink key={ref} href={url}>
                {text('ui.board.blocked-by', { blocker: ref })}
              </PageLink>
            ))}
          <Text size="sm" className="ticket-text">
            {body}
          </Text>
        </Stack>
      )}
    </Load>
  );
};

// Where the ticket stands, then each reason.
const Standing = ({ ticket }: { ticket: Ticket }): ReactNode => {
  const facts: [string, ReactNode][] = [
    [text('ui.column', { column: 'state' }), text('ui.tickets.state', { state: ticket.state })],
    [text('ui.column', { column: 'priority' }), ticket.priority],
    [text('ui.column', { column: 'risk' }), ticket.risk === null ? null : <Risk risk={ticket.risk} />],
  ];
  return (
    <>
      <dl className="ticket-facts">
        {facts.map(
          ([name, fact]) =>
            fact !== null && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{fact}</dd>
              </div>
            ),
        )}
      </dl>
      {ticket.reasons.map((reason) => (
        <Text key={reason} size="sm" className="ticket-reason">
          {reason}
        </Text>
      ))}
    </>
  );
};

// One ticket beside the list: where it stands, why, its text and its actions.
const Pane = ({
  client,
  ticket,
  sending,
  act,
  close,
}: {
  client: Api;
  ticket: Ticket;
  sending: boolean;
  act: Act;
  close: () => void;
}): ReactNode => (
  <SidePane
    title={ticket.title}
    onClose={close}
    foot={
      actionable(ticket) ? (
        <Group gap="xs">
          <Actions tickets={[ticket]} name={refOf(ticket)} sending={sending} act={act} />
        </Group>
      ) : undefined
    }
  >
    {/* The focus goes there, so Escape closes it. */}
    <div tabIndex={-1} ref={focusedInPlace}>
      <Stack gap="sm">
        <Anchor href={ticket.url} target="_blank" rel="noreferrer">
          {refOf(ticket)}
        </Anchor>
        <Standing ticket={ticket} />
        {actionable(ticket) && <Body client={client} issue={refOf(ticket)} />}
      </Stack>
    </div>
  </SidePane>
);

const matches = (ticket: Ticket, find: string): boolean =>
  `${ticket.title} ${refOf(ticket)}`.toLowerCase().includes(find.trim().toLowerCase());

// The rows of the shown tickets, each with its tick where a command takes it.
const Rows = ({
  tickets,
  empty,
  sending,
  act,
  open,
}: {
  tickets: readonly Ticket[];
  empty: string;
  sending: boolean;
  act: Act;
  open: (ref: string) => void;
}): ReactNode => {
  const byKey = new Map(tickets.map((ticket) => [refOf(ticket), ticket]));
  return (
    <div className="tickets-list">
      <Listing
        columns={COLUMNS}
        empty={empty}
        pick={{
          name: (key) => {
            const ticket = byKey.get(key);
            return ticket !== undefined && actionable(ticket) ? key : null;
          },
          actions: (keys) => (
            <Actions tickets={keys.flatMap((key) => byKey.get(key) ?? [])} sending={sending} act={act} />
          ),
        }}
        rows={tickets.map((ticket) => [
          refOf(ticket),
          <span className="queue-task">
            <UnstyledButton className="queue-title" data-opens onClick={() => open(refOf(ticket))}>
              {ticket.title}
            </UnstyledButton>
            <Text span size="sm" c="dimmed">
              #{ticket.number} <span title={ticket.repo}>{shortRepoOf(ticket.repo)}</span>
            </Text>
          </span>,
          text('ui.tickets.state', { state: ticket.state }),
          ticket.priority,
          ticket.risk === null ? null : <Risk risk={ticket.risk} />,
          ticket.reasons[0] ?? null,
        ])}
      />
    </div>
  );
};

// The search, a chip with its count for each state, and the tickets both keep. The search and the chip stay in the address.
const Found = ({
  tickets,
  none,
  ...rows
}: {
  tickets: readonly Ticket[];
  none: boolean;
  sending: boolean;
  act: Act;
  open: (ref: string) => void;
}): ReactNode => {
  const { q = '', state = 'all' } = useSearch({ from: '/tickets' });
  const navigate = useNavigate();
  const keep = (next: { q?: string | undefined; state?: TicketState | undefined }): void =>
    void navigate({ to: '.', search: (before) => ({ ...before, ...next }), replace: true });
  const found = tickets.filter((ticket) => matches(ticket, q));
  const of = (chip: (typeof CHIPS)[number]): Ticket[] =>
    found.filter((ticket) => chip === 'all' || ticket.state === chip);
  const shown = of(state).length;
  const before = useRef(shown);
  const box = useRef<HTMLDivElement>(null);
  // An action that empties the list takes its focused button along: the focus goes to the picked chip.
  useEffect(() => {
    if (before.current > 0 && shown === 0 && document.activeElement === document.body) {
      box.current?.querySelector<HTMLElement>('.filter-chips input:checked')?.focus();
    }
    before.current = shown;
  }, [shown]);
  return (
    <Stack gap="md" ref={box}>
      <TextInput
        type="search"
        label={text('ui.queue.find')}
        value={q}
        onChange={(event) => keep({ q: event.currentTarget.value || undefined })}
      />
      <FilterChips
        name={text('ui.tickets.filter')}
        values={CHIPS}
        picked={state}
        label={(chip) => `${text('ui.tickets.state', { state: chip })} ${String(of(chip).length)}`}
        pick={(chip) => keep({ state: chip === 'all' ? undefined : chip })}
      />
      <Rows tickets={of(state)} empty={none ? text('ui.tickets.none') : text('ui.tickets.empty')} {...rows} />
    </Stack>
  );
};

const List = ({ client, list }: { client: Api; list: Listed }): ReactNode => {
  const { said, failed, sending, act } = useTicketActions(client);
  const [opened, setOpened] = useState<string | null>(null);
  const open = list.tickets.find((ticket) => refOf(ticket) === opened);
  return (
    <>
      <SaidLine said={said} failed={failed} />
      <Scoped refs={list.tickets.map(({ repo }) => repo)}>
        {(inScope) => (
          <WithFindings findings={list.findings}>
            <Found
              tickets={list.tickets.filter(({ repo }) => inScope(repo))}
              none={list.tickets.length === 0}
              sending={sending}
              act={act}
              open={setOpened}
            />
          </WithFindings>
        )}
      </Scoped>
      {open !== undefined && (
        <Pane
          key={refOf(open)}
          client={client}
          ticket={open}
          sending={sending}
          act={act}
          close={() => setOpened(null)}
        />
      )}
    </>
  );
};

/** The form that files an idea, over every open ticket of the watched projects and where it stands, from `cedarloom tickets`. */
export const Tickets = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <Stack gap="lg">
    <IdeaForm client={client} watched={watched} />
    <div>
      <Load
        queryKey={['tickets']}
        request={() => client.GET('/api/tickets')}
        pending={<ListingSkeleton columns={COLUMNS} lines={2} />}
      >
        {(list) => <List client={client} list={list} />}
      </Load>
    </div>
  </Stack>
);
