import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { useAtOnce } from './free-now.tsx';
import { text } from './message.ts';
import { namesOf, type Organization, ownersOwn, type Project } from './projects-model.ts';

// What the question says of the tickets that wait and of the agents that are free for them.
const useTicketsText = (client: Api, followers: readonly Project[]): string => {
  const { host, cap } = useAtOnce(client);
  if (followers.some(({ waiting }) => waiting === null)) return text('ui.projects.ask.unread');
  const waiting = followers.reduce((sum, one) => sum + (one.waiting ?? 0), 0);
  if (waiting === 0) return text('ui.projects.ask.none');
  const where = followers.filter((one) => (one.waiting ?? 0) > 0).length;
  const lead = text('ui.projects.ask.waiting', { count: waiting, where });
  if (host === undefined || cap === undefined) return lead;
  const free = Math.max(0, cap - host.workers);
  return free > 0
    ? `${lead} ${text('ui.projects.ask.free', { free, max: cap, count: Math.min(free, waiting) })}`
    : `${lead} ${text('ui.projects.ask.busy', { max: cap })}`;
};

const Asked = ({
  client,
  organization,
  confirm,
  close,
}: {
  client: Api;
  organization: Organization;
  confirm: () => void;
  close: () => void;
}): ReactNode => {
  const keepers = ownersOwn(organization);
  const followers = organization.projects.filter(({ modeFrom }) => modeFrom !== 'own');
  const count = followers.length;
  const tickets = useTicketsText(client, followers);
  return (
    <Stack gap="sm">
      <Text size="sm">{text('ui.projects.ask.about', { count, owner: organization.owner })}</Text>
      <Text size="sm">{tickets}</Text>
      {keepers.length > 0 && (
        <Text size="sm">{text('ui.projects.ask.keep', { count: keepers.length, names: namesOf(keepers) })}</Text>
      )}
      <Text size="xs" c="dimmed">
        {text('ui.projects.ask.undo')}
      </Text>
      <Group justify="flex-end">
        <Button variant="default" data-autofocus onClick={close}>
          {text('ui.projects.ask.cancel')}
        </Button>
        <Button onClick={confirm}>{text('ui.projects.ask.confirm', { count })}</Button>
      </Group>
    </Stack>
  );
};

/**
 * The one question, before a whole organization becomes Active. It stays mounted while closed: a dialog mounted open does
 * not give the focus back to the switch.
 */
export const Question = ({
  client,
  organization,
  open,
  confirm,
  close,
}: {
  client: Api;
  /** The last one asked about. */
  organization: Organization | undefined;
  open: boolean;
  confirm: (organization: Organization) => void;
  close: () => void;
}): ReactNode => (
  <Modal
    opened={open && organization !== undefined}
    onClose={close}
    title={organization !== undefined && text('ui.projects.ask.title', { owner: organization.owner })}
    closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
  >
    {organization !== undefined && (
      <Asked client={client} organization={organization} close={close} confirm={() => confirm(organization)} />
    )}
  </Modal>
);
