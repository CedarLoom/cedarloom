import { type AgentSetup, type ConfigScope, ModelRole, type SettingsRead } from '@cedarloom/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { RoleCard } from './role-card.tsx';
import { SettingLines } from './setting-line.tsx';

/** The row of each model role, which writes to `scope`. */
export const RoleCards = ({
  client,
  setup,
  settings,
  scope,
  only,
}: {
  client: Api;
  setup: AgentSetup;
  settings: SettingsRead;
  scope: ConfigScope;
  /** The keys of the roles to show, every one without. */
  only?: readonly string[] | undefined;
}): ReactNode => (
  <SettingLines>
    {ModelRole.options
      .filter((role) => only?.includes(`models.${role}`) !== false)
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
