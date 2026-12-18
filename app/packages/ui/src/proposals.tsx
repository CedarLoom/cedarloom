import { DismissType } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Modal, Paper, Radio, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { pageOf } from './github-page.ts';
import { Empty } from './listing.tsx';
import { Failed, Load, refusalText } from './load.tsx';
import { text } from './message.ts';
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

// One open proposal: its title, repository, origin and age, why, impact and evidence, and its two actions.
const Card = ({ proposal, act }: { proposal: Proposal; act: (act: Act) => void }): ReactNode => (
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
      <Group gap="xs">
        <Button size="xs" onClick={() => act('file')}>
          {text('ui.proposals.act', { act: 'file' })}
        </Button>
        <Button size="xs" variant="default" onClick={() => act('dismiss')}>
          {text('ui.proposals.act', { act: 'dismiss' })}
        </Button>
      </Group>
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
 * The watcher's open local proposals from `cedarloom proposals list`, each with File, which opens an issue in its
 * repository, and Dismiss, which keeps it from being proposed again; each asks in a dialog first and shows its answer there.
 */
export const ProposalsView = ({ client }: { client: Api }): ReactNode => {
  const [acting, setActing] = useState<{ proposal: Proposal; act: Act } | null>(null);
  return (
    <>
      <Load queryKey={['proposals']} request={() => client.GET('/api/proposals')}>
        {({ proposals }) => (
          <Section title={text('ui.kaizen.section', { section: 'proposals' })}>
            <Stack gap="md">
              {proposals.length === 0 && <Empty>{text('ui.proposals.empty')}</Empty>}
              {proposals.map((proposal) => (
                <Card key={proposal.id} proposal={proposal} act={(act) => setActing({ proposal, act })} />
              ))}
            </Stack>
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
