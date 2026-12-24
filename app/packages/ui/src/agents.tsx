import { type AgentSetup, type ConfigScope, ModelRole, type SettingsRead } from '@cedarloom/core';
import { Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { useConfigClone } from './config-clone.ts';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { RoleCard } from './role-card.tsx';
import { ScopePick } from './scope-pick.tsx';
import { Section } from './section.tsx';
import { matches } from './setting-rows.ts';

/** The card of each model role, which writes to `scope`; only those whose key or name holds `query`. */
export const RoleCards = ({
  client,
  setup,
  settings,
  scope,
  query = '',
}: {
  client: Api;
  setup: AgentSetup;
  settings: SettingsRead;
  scope: ConfigScope;
  query?: string;
}): ReactNode => (
  <Stack gap="sm">
    {ModelRole.options
      .filter((role) => matches(query, `models.${role}`, text('ui.agents.role-name', { role })))
      .map((role) => (
        // Keyed by layer too, so a draft never moves to another one.
        <RoleCard
          key={`${scope}-${role}`}
          client={client}
          setup={setup}
          settings={settings}
          role={role}
          scope={scope}
        />
      ))}
  </Stack>
);

const AgentsEditor = ({
  client,
  setup,
  settings,
}: {
  client: Api;
  setup: AgentSetup;
  settings: SettingsRead;
}): ReactNode => {
  const [scope, setScope] = useState<ConfigScope>('user');
  return (
    <Stack gap="lg">
      <Text>{text('ui.agents.intro')}</Text>
      <ScopePick repo={setup.repo} scope={scope} pick={setScope} label={text('ui.agents.scopes')} />
      <Section title={text('ui.agents.section')}>
        <RoleCards client={client} setup={setup} settings={settings} scope={scope} />
      </Section>
    </Stack>
  );
};

/**
 * The Agents tab, the one place that edits model roles: what each runs, and per config layer its models, grade or
 * choice per risk class, written through `cedarloom config set`.
 */
export const Agents = ({ client }: { client: Api }): ReactNode => {
  const agents = useConfigClone('agents');
  const settings = useConfigClone('settings');
  return (
    <Load queryKey={agents.key} request={() => client.GET('/api/agents', { params: { query: agents.query } })}>
      {(setup) => (
        <Load
          queryKey={settings.key}
          request={() => client.GET('/api/settings', { params: { query: settings.query } })}
        >
          {(read) => <AgentsEditor client={client} setup={setup} settings={read} />}
        </Load>
      )}
    </Load>
  );
};
