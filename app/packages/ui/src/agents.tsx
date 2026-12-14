import { Code, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';

/** Each model role with the config layer that set it, and each scheduled run with its triggers, from `cedarloom config show`. */
export const Agents = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['agents']} request={() => client.GET('/api/agents')}>
    {({ roles, automations }) => (
      <Stack gap="lg">
        <Text>{text('ui.agents.intro')}</Text>
        <Section title={text('ui.agents.section', { section: 'roles' })}>
          <Listing
            columns={['role', 'agent', 'model', 'effort', 'layer']}
            empty={text('ui.empty')}
            rows={roles.map(({ role, agent, model, command, effort, layer }, index) => [
              String(index),
              role,
              command === null ? agent : <Code>{command}</Code>,
              model ?? '',
              effort ?? '',
              layer ?? '',
            ])}
          />
        </Section>
        <Section title={text('ui.agents.section', { section: 'automations' })}>
          <Listing
            columns={['run', 'state', 'time', 'merges']}
            numbers={['merges']}
            empty={text('ui.empty')}
            rows={automations.map(({ run, on, time, merges }) => [
              run,
              run,
              <StatusBadge kind="schedule" status={on ? 'on' : 'off'}>
                {text('ui.agents.state', { state: on ? 'on' : 'off' })}
              </StatusBadge>,
              time ?? '',
              merges === null ? '' : String(merges),
            ])}
          />
        </Section>
      </Stack>
    )}
  </Load>
);
