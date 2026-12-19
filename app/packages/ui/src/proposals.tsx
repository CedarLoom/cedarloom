import { type AttentionMarks, DismissType, entryState, type MarkAction, proposalEntry } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Modal, Paper, Radio, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { MarkButtons, MarkedList, type Marks, useHeld, WithMarks } from './attention-marks.tsx';
import { StatusBadge } from './badge.tsx';
import { pageOf } from './github-page.ts';
import { Empty } from './listing.tsx';
import { Failed, Load, refusalText } from './load.tsx';
import { text } from './message.ts';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import type { components } from './openapi.d.ts';
import { When } from './when.tsx';

type Proposal = components['schemas']['ProposalList']['proposals'][number];
type Act = 'file' | 'dismiss';
// What the dialog shows: the question, the request on its way, or its answer: the filed issue, the dismissal or why not.
type Step =
  | 'asking'
  | 'sending'
  | { filed: components['schemas']['ProposalFiled'] }
  | { dismissed: DismissType }
  | { failed: string };

const FIELDS = ['why', 'impact', 'evidence'] as const;

// File and Dismiss while the proposal is open, then its marks.
const Actions = ({
  proposal,
  act,
  marks,
}: {
  proposal: Proposal;
  act: (act: Act) => void;
  marks: Marks<Proposal>;
}): ReactNode => (
  <Group gap="xs">
    {proposal.status === 'open' && (
      <>
        <Button size="xs" onClick={() => act('file')}>
          {text('ui.proposals.act', { act: 'file' })}
        </Button>
        <Button size="xs" variant="default" onClick={() => act('dismiss')}>
          {text('ui.proposals.act', { act: 'dismiss' })}
        </Button>
      </>
    )}
    <MarkButtons marks={marks} item={proposal} lists />
  </Group>
);

// One proposal: its title, repository, origin and age, why, impact and evidence, File and Dismiss while open, and marks.
const Card = ({
  proposal,
  act,
  marks,
}: {
  proposal: Proposal;
  act: (act: Act) => void;
  marks: Marks<Proposal>;
}): ReactNode => (
  <Paper withBorder radius="md" p="md" component="article" aria-label={proposal.title}>
    <Stack gap="xs">
      <Title order={3} size="h5">
        {proposal.title}
      </Title>
      <Group gap="xs">
        <Anchor href={pageOf(proposal.repo, null)} target="_blank" rel="noreferrer" size="sm">
          {proposal.repo}
        </Anchor>
        <Text size="sm" c="dimmed">
          {text('ui.proposals.origin', { origin: proposal.origin })}
        </Text>
        <Text size="sm" c="dimmed">
          <When time={proposal.createdAt} />
        </Text>
        {proposal.removal && (
          <StatusBadge kind="proposal" status="removal">
            {text('ui.proposals.removal')}
          </StatusBadge>
        )}
        {proposal.recurrenceOf !== undefined && (
          <Text size="sm" c="dimmed">
            {text('ui.proposals.recurs', { id: proposal.recurrenceOf })}
          </Text>
        )}
      </Group>
      {FIELDS.map((field) => (
        <Text key={field} size="sm">
          <Text span fw={600} inherit>
            {text('ui.proposals.field', { field })}
          </Text>{' '}
          {proposal[field]}
        </Text>
      ))}
      <Actions proposal={proposal} act={act} marks={marks} />
    </Stack>
  </Paper>
);

// The answer of a File or Dismiss: the issue it opened, the dismissal, or why the command refused.
const Answered = ({ step }: { step: Exclude<Step, 'asking' | 'sending'> }): ReactNode => {
  if ('dismissed' in step) return <Text size="sm">{text('ui.proposals.dismissed', { type: step.dismissed })}</Text>;
  if ('failed' in step) return <Failed message={step.failed} focus />;
  const { repo, issue, url } = step.filed;
  return (
    <Text size="sm">
      {text('ui.proposals.filed')}{' '}
      <Anchor href={url} target="_blank" rel="noreferrer">
        {issue === null ? url : `${repo}#${String(issue)}`}
      </Anchor>
    </Text>
  );
};

// What File would post, or why Dismiss dismisses it, which decides whether it can be proposed again.
const Question = ({
  proposal,
  act,
  type,
  setType,
}: {
  proposal: Proposal;
  act: Act;
  type: DismissType;
  setType: (type: DismissType) => void;
}): ReactNode =>
  act === 'file' ? (
    <Stack gap="xs">
      <Text size="sm">{text('ui.proposals.file-ask', { repo: proposal.repo })}</Text>
      {proposal.removal && <Text size="sm">{text('ui.proposals.removal-note')}</Text>}
      <Code block style={{ whiteSpace: 'pre-wrap', maxHeight: '40vh', overflow: 'auto' }}>
        {proposal.body}
      </Code>
    </Stack>
  ) : (
    <Radio.Group<DismissType> label={text('ui.proposals.dismiss-ask')} value={type} onChange={setType}>
      <Stack gap="xs" mt="xs">
        {DismissType.options.map((option) => (
          <Radio key={option} value={option} label={text('ui.proposals.dismiss-type', { type: option })} />
        ))}
      </Stack>
    </Radio.Group>
  );

// The step of one action on one proposal, and its confirm, which sends it and then reads the proposals again.
const useAct = (
  client: Api,
  proposal: Proposal,
  act: Act,
): { step: Step; type: DismissType; setType: (type: DismissType) => void; confirm: () => Promise<void> } => {
  const [step, setStep] = useState<Step>('asking');
  const [type, setType] = useState<DismissType>('wontfix');
  const queries = useQueryClient();
  const confirm = async (): Promise<void> => {
    setStep('sending');
    try {
      const answer = await (act === 'file'
        ? client.POST('/api/proposals/file', { body: { id: proposal.id } })
        : client.POST('/api/proposals/dismiss', { body: { id: proposal.id, type } }));
      if (!answer.response.ok || answer.data === undefined) return setStep({ failed: refusalText(answer.error) });
      setStep('url' in answer.data ? { filed: answer.data } : { dismissed: answer.data.type });
      await queries.invalidateQueries({ queryKey: ['proposals'] });
    } catch (error) {
      setStep({ failed: refusalText(undefined) });
      throw error;
    }
  };
  return { step, type, setType, confirm };
};

// The dialog of one action on one proposal: the question with Confirm and Cancel, then the answer with Close.
const Confirm = ({
  client,
  proposal,
  act,
  close,
}: {
  client: Api;
  proposal: Proposal;
  act: Act;
  close: () => void;
}): ReactNode => {
  const { step, type, setType, confirm } = useAct(client, proposal, act);
  const asking = step === 'asking' || step === 'sending';
  return (
    <Modal
      opened
      onClose={close}
      title={text('ui.proposals.confirm-title', { act, title: proposal.title })}
      size="lg"
      withCloseButton={step !== 'sending'}
      closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
      closeOnEscape={step !== 'sending'}
      closeOnClickOutside={step !== 'sending'}
    >
      <Stack gap="md">
        {asking ? <Question proposal={proposal} act={act} type={type} setType={setType} /> : <Answered step={step} />}
        <Group gap="xs" justify="flex-end">
          {asking && (
            <Button
              size="xs"
              color={act === 'dismiss' ? 'red' : undefined}
              loading={step === 'sending'}
              onClick={() => void confirm()}
            >
              {text('ui.proposals.confirm', { act })}
            </Button>
          )}
          <Button size="xs" variant="default" disabled={step === 'sending'} onClick={close}>
            {text(asking ? 'ui.feature.cancel' : 'ui.proposals.close')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};

/**
 * Marks for proposals: filed is resolved as Approved and dismissed as Dismissed by `proposals.jsonl`, and Restore opens
 * a dismissed one again unless a later proposal of it replaced it; an open one takes Mark seen and its Restore from the
 * attention marks. `kept` holds the ones acted on in this view in their slots.
 */
const useProposalMarks = (
  client: Api,
  proposals: readonly Proposal[],
  marked: AttentionMarks['marks'] | null,
  kept: ReadonlySet<string>,
): Marks<Proposal> => {
  const keyOf = (proposal: Proposal): string => proposalEntry(proposal).id;
  const { held, mark } = useHeld(client, keyOf, (proposal) => [keyOf(proposal)]);
  const queries = useQueryClient();
  const restore = async (dismissed: readonly Proposal[]): Promise<string | null> => {
    const answers = await Promise.all(
      dismissed.map(({ id }) => client.POST('/api/proposals/restore', { body: { id } })),
    );
    await queries.invalidateQueries({ queryKey: ['proposals'] });
    const refused = answers.find(({ response }) => !response.ok);
    return refused === undefined ? null : refusalText(refused.error);
  };
  return {
    stateOf: (proposal) =>
      proposal.status === 'open'
        ? (held.get(keyOf(proposal))?.state ?? entryState(proposalEntry(proposal), marked))
        : 'resolved',
    keyOf,
    nameOf: ({ title }) => title,
    approves: ({ status }) => status === 'filed',
    holds: (proposal) => held.has(keyOf(proposal)) || kept.has(proposal.id),
    resolves: false,
    restores: ({ id, status }) => status !== 'filed' && !proposals.some(({ recurrenceOf }) => recurrenceOf === id),
    mark: async (picked: readonly Proposal[], action: MarkAction) => {
      const dismissed = picked.filter(({ status }) => status === 'dismissed');
      const open = picked.filter(({ status }) => status === 'open');
      return action === 'restore' && dismissed.length > 0 ? restore(dismissed) : mark(open, action);
    },
  };
};

// The proposals with their marks, the resolved ones left out until Show resolved asks for them.
const Proposals = ({
  client,
  proposals,
  marked,
  kept,
  act,
}: {
  client: Api;
  proposals: readonly Proposal[];
  marked: AttentionMarks['marks'] | null;
  kept: ReadonlySet<string>;
  act: (proposal: Proposal, act: Act) => void;
}): ReactNode => {
  const marks = useProposalMarks(client, proposals, marked, kept);
  return (
    <MarkedList marks={marks} items={proposals} approves={false}>
      {(shown) => (
        <Stack gap="md">
          {shown.length === 0 && <Empty>{text('ui.proposals.empty')}</Empty>}
          {shown.map((proposal) => (
            <Card key={proposal.id} proposal={proposal} marks={marks} act={(chosen) => act(proposal, chosen)} />
          ))}
        </Stack>
      )}
    </MarkedList>
  );
};

/**
 * The watcher's local proposals from `cedarloom proposals list`, each open one with File, which opens an issue in its
 * repository, and Dismiss, which keeps it from being proposed again; each asks in a dialog first and shows its answer
 * there. Filed and dismissed ones show where asked, a dismissed one with Restore. Only the filter's repositories show.
 */
export const ProposalsView = ({ client }: { client: Api }): ReactNode => {
  const [acting, setActing] = useState<{ proposal: Proposal; act: Act } | null>(null);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      <Load queryKey={['proposals']} request={() => client.GET('/api/proposals')}>
        {({ proposals }) => (
          <Section title={text('ui.kaizen.section', { section: 'proposals' })}>
            <WithMarks client={client}>
              {(marked) => (
                <Scoped refs={proposals.map(({ repo }) => repo)}>
                  {(keep) => (
                    <Proposals
                      client={client}
                      proposals={proposals.filter(({ repo }) => keep(repo))}
                      marked={marked}
                      kept={kept}
                      act={(proposal, act) => {
                        setKept(new Set([...kept, proposal.id]));
                        setActing({ proposal, act });
                      }}
                    />
                  )}
                </Scoped>
              )}
            </WithMarks>
          </Section>
        )}
      </Load>
      {/* Outside Load, so a failed reread keeps the answer shown. */}
      {acting !== null && (
        <Confirm
          key={`${acting.proposal.id} ${acting.act}`}
          client={client}
          proposal={acting.proposal}
          act={acting.act}
          close={() => setActing(null)}
        />
      )}
    </>
  );
};
