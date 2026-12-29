import { type AgentSetup, type ConfigScope, ModelRole, type SettingsRead } from '@cedarloom/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { text } from './message.ts';
import { RoleCard } from './role-card.tsx';
import { SettingLines } from './setting-line.tsx';
import { matches } from './setting-rows.ts';

/** The row of each model role, which writes to `scope`; only those whose key or name holds `query`. */
export const RoleCards = ({
  client,
  setup,
  settings,
  scope,
  query = '',
  only,
}: {
  client: Api;
  setup: AgentSetup;
  settings: SettingsRead;
  scope: ConfigScope;
  query?: string;
  /** The keys of the roles to show, every one without. */
  only?: readonly string[] | undefined;
}): ReactNode => (
  <SettingLines>
    {ModelRole.options
      .filter((role) => only?.includes(`models.${role}`) !== false)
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
