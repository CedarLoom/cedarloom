import { type AttentionMarks, DismissType, entryState, type MarkAction, proposalEntry } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Modal, Radio, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { MarkButtons, MarkedList, type Marks, useHeld, WithMarks } from './attention-marks.tsx';
import { StatusBadge } from './badge.tsx';
import { SidePane } from './frame.tsx';
import { useLinks } from './github-page.ts';
import { PageLink } from './page-link.tsx';
import { Listing } from './listing.tsx';
import { Failed, focused, Load, refusalText } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import type { components } from './openapi.d.ts';
import { When } from './when.tsx';

type Proposal = components['schemas']['ProposalList']['proposals'][number];
type Act = 'file' | 'dismiss';
// The answer of a File or Dismiss: the filed issue or the dismissal.
type Done = components['schemas']['ProposalFiled'] | { type: DismissType };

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
    <MarkButtons marks={marks} item={proposal} />
  </Group>
);

// One proposal: its title, repository, origin and age, why, impact and evidence.
const Card = ({ proposal }: { proposal: Proposal }): ReactNode => {
  const links = useLinks();
  return (
    <Stack gap="xs" component="article" aria-label={proposal.title}>
      <Title order={3} size="h5" tabIndex={-1} ref={focused}>
        {proposal.title}
      </Title>
      <Group gap="xs">
        <PageLink href={links.page(proposal.repo, null)} target="_blank" rel="noreferrer" size="sm">
          {proposal.repo}
        </PageLink>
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
    </Stack>
  );
};

// The answer of a File or Dismiss: the issue it opened, the dismissal, or why the command refused.
const Answered = ({ done, failed }: { done: Done | undefined; failed: string | null }): ReactNode => {
  if (failed !== null) return <Failed message={failed} focus />;
  if (done === undefined) return null;
  if (!('url' in done)) return <Text size="sm">{text('ui.proposals.dismissed', { type: done.type })}</Text>;
  const { repo, issue, url } = done;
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

// One action on one proposal: its dismissal's reason, and its confirm, which sends it and then reads the proposals again.
const useAct = (client: Api, proposal: Proposal, act: Act) => {
  const [type, setType] = useState<DismissType>('wontfix');
  const queries = useQueryClient();
  const request = useRequest(async () =>
    accepted<Done>(
      await (act === 'file'
        ? client.POST('/api/proposals/file', { body: { id: proposal.id } })
        : client.POST('/api/proposals/dismiss', { body: { id: proposal.id, type } })),
    ),
  );
  const confirm = async (): Promise<void> => {
    if (await request.send()) await queries.invalidateQueries({ queryKey: ['proposals'] });
  };
  return { request, type, setType, confirm };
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
  const { request, type, setType, confirm } = useAct(client, proposal, act);
  const { data, error, sending } = request;
  const asking = data === undefined && error === null;
  return (
    <Modal
      opened
      onClose={close}
      title={text('ui.proposals.confirm-title', { act, title: proposal.title })}
      size="lg"
      withCloseButton={!sending}
      closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
      closeOnEscape={!sending}
      closeOnClickOutside={!sending}
    >
      <Stack gap="md">
        {asking ? (
          <Question proposal={proposal} act={act} type={type} setType={setType} />
        ) : (
          <Answered done={data} failed={error} />
        )}
        <Group gap="xs" justify="flex-end">
          {asking && (
            <Button
              size="xs"
              color={act === 'dismiss' ? 'red' : undefined}
              loading={sending}
              onClick={() => void confirm()}
            >
              {text('ui.proposals.confirm', { act })}
            </Button>
          )}
          <Button size="xs" variant="default" disabled={sending} onClick={close}>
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
  const { held, mark } = useHeld(client, keyOf, (proposal) => [proposalEntry(proposal)]);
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

// A proposal in the side column, with File, Dismiss and its marks in the foot.
const ProposalPane = ({
  proposal,
  act,
  marks,
  close,
}: {
  proposal: Proposal;
  act: (proposal: Proposal, act: Act) => void;
  marks: Marks<Proposal>;
  close: () => void;
}): ReactNode => (
  <SidePane
    title={text('ui.kaizen.pane', { kind: 'proposal' })}
    onClose={close}
    foot={<Actions proposal={proposal} act={(chosen) => act(proposal, chosen)} marks={marks} />}
  >
    <Card proposal={proposal} />
  </SidePane>
);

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
  const [open, setOpen] = useState<string | null>(null);
  const opened = proposals.find(({ id }) => id === open);
  return (
    <>
      <MarkedList marks={marks} items={proposals} approves={false}>
        {(shown) => (
          <Listing
            columns={['title', 'repo', 'status']}
            empty={text('ui.proposals.empty')}
            rows={shown.map((proposal) => [
              proposal.id,
              <div>
                <Anchor
                  component="button"
                  type="button"
                  data-opens
                  ta="left"
                  aria-current={proposal.id === open ? 'true' : undefined}
                  onClick={() => setOpen(proposal.id)}
                >
                  {proposal.title}
                </Anchor>
                <Text size="xs" c="dimmed">
                  {proposal.why}
                </Text>
              </div>,
              proposal.repo,
              text('ui.proposals.status', { status: proposal.status }),
            ])}
          />
        )}
      </MarkedList>
      {opened !== undefined && <ProposalPane proposal={opened} act={act} marks={marks} close={() => setOpen(null)} />}
    </>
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
