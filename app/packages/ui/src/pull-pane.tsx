import './inbox.css';
import './pulls.css';
import type { Finding } from '@cedarloom/core';
import { Anchor, Stack, Text, Title } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { useAttention } from './attention.tsx';
import { WithFindings } from './findings.tsx';
import { SidePane } from './frame.tsx';
import type { Answers, Shown as ShownAsk } from './inbox-answers.ts';
import { asksOf } from './inbox-asks.ts';
import { AskCard, type CardProps } from './inbox-card.tsx';
import { useInboxJournal } from './inbox-gates.tsx';
import { gateTask, type OpenGate } from './open-gates.ts';
import { FailedAnswer, focusedInPlace, Pending, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { type Pull, PullProof, WhatWaits } from './pull-parts.tsx';
import { PullLink } from './pull-link.tsx';
import { RowAction } from './row-action.tsx';
import { pullFix } from './row-actions.ts';
import { jobStatusText, workText } from './starts.tsx';

/** The pull request of a row, as the list reads it. */
export interface PaneRow {
  repo: string;
  number: number;
  title: string;
}

// The ask of the pull request's open gate, by the title of its row. It stays once the journal drops the gate, so the card
// says what became of it; null without one.
const useGateAsk = (journal: ReturnType<typeof useInboxJournal>, reference: string, title: string): ShownAsk | null => {
  const open = journal.gates.find((gate) => gateTask(gate).toLowerCase() === reference.toLowerCase()) ?? null;
  const [held, setHeld] = useState<OpenGate | null>(open);
  if (open !== null && open.head !== held?.head) setHeld(open);
  const [ask] = held === null ? [] : asksOf([held], [], { steps: [], overview: null });
  return ask === undefined ? null : { ask: { ...ask, title }, gone: open === null };
};

// What the pull request says of itself: its proof, what it waits for, its workers and the way to its changes.
const Proof = ({
  client,
  pull,
  gated,
}: {
  client: Api;
  pull: Pull & { findings: Finding[] };
  gated: boolean;
}): ReactNode => (
  <WithFindings findings={pull.findings}>
    <PullProof pull={pull} gated={gated} />
    <WhatWaits pull={pull} />
    {pull.workers.map(({ job, kind, status, model }) => (
      <Text key={job} size="sm" component="div">
        <StatusBadge kind="job" status={status}>
          {jobStatusText(status)}
        </StatusBadge>{' '}
        {[workText(kind), ...(model === null ? [] : [model])].join(', ')}
      </Text>
    ))}
    <div>
      <RowAction client={client} fix={pullFix(pull)} />
    </div>
    <Anchor className="lone-link" size="sm" href={pull.url}>
      {text('ui.pull.changes')}
    </Anchor>
  </WithFindings>
);

// Which pull request the column holds; its title takes the focus as the column opens.
const Heading = ({ title, reference }: { title: string; reference: string }): ReactNode => (
  <div>
    <Title order={3} size="h5" tabIndex={-1} ref={focusedInPlace}>
      {title}
    </Title>
    <Text size="sm" c="dimmed">
      {reference}
    </Text>
  </div>
);

// The Inbox's card of the open gate. A new commit's gate opens a new card, so no question asked for the commit before
// takes a press for it; an answered one opens anew too and takes the focus its buttons lose.
const GateCard = ({ shown, ...of }: Pick<CardProps, 'client' | 'answers' | 'attention' | 'shown'>): ReactNode => {
  const [answered, setAnswered] = useState<string | null>(null);
  const by = answered === shown.ask.key ? 'answer' : 'list';
  return (
    <AskCard {...of} key={`${by} ${shown.ask.key}`} shown={shown} by={by} answered={({ key }) => setAnswered(key)} />
  );
};

/** A pull request in the side column: its proof, what it waits for and, where its gate is open, the Inbox's card. */
export const PullPane = ({
  client,
  row,
  answers,
  onClose,
}: {
  client: Api;
  row: PaneRow;
  answers: Answers;
  onClose: () => void;
}): ReactNode => {
  const reference = `${row.repo}#${String(row.number)}`;
  const attention = useAttention(client, false);
  const journal = useInboxJournal(client);
  const card = useGateAsk(journal, reference, row.title);
  const read = useAnswer(['pull', reference], () =>
    client.GET('/api/pulls/view', { params: { query: { ref: reference } } }),
  );
  return (
    <SidePane
      title={text('ui.pulls.pane')}
      onClose={onClose}
      foot={
        <PullLink repo={row.repo} number={row.number}>
          {text('ui.pulls.open')}
        </PullLink>
      }
    >
      <Stack className="pull-pane pull-text">
        <Heading title={row.title} reference={reference} />
        {/* One loader until both answered, so no card moves the proof. */}
        {read.answered === null || journal.answered === null ? (
          <Pending reads="pulls" />
        ) : (
          <>
            {/* The card says itself why the pull request was not read. */}
            <Shown {...read} failed={(alert) => (card === null ? alert : null)}>
              {(pull) => <Proof client={client} pull={pull} gated={card !== null} />}
            </Shown>
            <FailedAnswer {...journal} />
            {card !== null && <GateCard client={client} answers={answers} attention={attention} shown={card} />}
          </>
        )}
      </Stack>
    </SidePane>
  );
};
