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
import { type Answers, sentOf } from './inbox-answers.ts';
import { asksOf } from './inbox-asks.ts';
import { AskCard } from './inbox-card.tsx';
import { gateTask, type OpenGate, useInboxJournal } from './inbox-gates.tsx';
import { FailedAnswer, focusedInPlace, Load } from './load.tsx';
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
  url: string;
  title: string;
}

// The ask of the pull request's open gate, held so its card says what became of the answer; null once a gate left the
// journal that was not answered here.
const useGateAsk = (client: Api, reference: string, title: string, answers: Answers) => {
  const journal = useInboxJournal(client);
  const open = journal.gates.find((gate) => gateTask(gate).toLowerCase() === reference.toLowerCase()) ?? null;
  const [held, setHeld] = useState<OpenGate | null>(open);
  if (open !== null && open.head !== held?.head) setHeld(open);
  const [ask] = held === null ? [] : asksOf([held], [], { steps: [], overview: null });
  const gone = open === null;
  const answered = ask !== undefined && sentOf(answers.sent, ask) !== undefined;
  const card = ask === undefined || (gone && !answered) ? null : { ask: { ...ask, title }, gone };
  return { journal, card };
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
    <Anchor size="sm" href={pull.url}>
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
  const { journal, card } = useGateAsk(client, reference, row.title, answers);
  return (
    <SidePane
      title={text('ui.pulls.pane')}
      onClose={onClose}
      foot={<PullLink {...row}>{text('ui.pulls.open')}</PullLink>}
    >
      <Stack className="pull-pane pull-text">
        <Heading title={row.title} reference={reference} />
        <Load
          queryKey={['pull', reference]}
          request={() => client.GET('/api/pulls/view', { params: { query: { ref: reference } } })}
          reads="pulls"
        >
          {(pull) => <Proof client={client} pull={pull} gated={card !== null} />}
        </Load>
        <FailedAnswer {...journal} />
        {card !== null && (
          <AskCard
            client={client}
            answers={answers}
            attention={attention}
            shown={card}
            by="press"
            answered={() => undefined}
          />
        )}
      </Stack>
    </SidePane>
  );
};
