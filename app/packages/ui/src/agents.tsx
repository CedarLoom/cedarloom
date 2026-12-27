import { type AgentSetup, type ConfigScope, ModelRole, type SettingsRead } from '@cedarloom/core';
import { Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { text } from './message.ts';
import { RoleCard } from './role-card.tsx';
import { Section } from './section.tsx';
import { SettingLines } from './setting-line.tsx';
import { matches } from './setting-rows.ts';

/** The row of each model role, which writes to `scope`; only those whose key or name holds `query`. */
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
  <SettingLines>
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
  </SettingLines>
);

/**
 * The Agents tab, which edits the model roles of the user config: what each runs, and its models, grade or choice per
 * risk class, written through `cedarloom config set`.
 */
export const Agents = ({
  client,
  setup,
  settings,
}: {
  client: Api;
  setup: AgentSetup;
  settings: SettingsRead;
}): ReactNode => (
  <Stack gap="lg">
    <Text>{text('ui.agents.intro')}</Text>
    <Section title={text('ui.agents.section')}>
      <RoleCards client={client} setup={setup} settings={settings} scope="user" />
    </Section>
  </Stack>
);
