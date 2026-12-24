import { Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { Agents } from './agents.tsx';
import type { Api } from './api.ts';
import { configKey } from './config-clone.ts';
import { Config } from './config.tsx';
import { ExtensionSettings } from './extension-settings.tsx';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { Features } from './features.tsx';
import { WithFindings } from './findings.tsx';
import { Answers, type Asked, dataOf, FailedAnswer, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { OverridesContext } from './overridden.tsx';
import { SettingsForm } from './settings-form.tsx';
import { SETTINGS_TABS, type SettingsTab } from './settings-tab.ts';
import { Shortcuts } from './shortcuts.tsx';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';

interface ConfigTabProps {
  client: Api;
  overrides: Asked<components['schemas']['SettingOverrides']>;
}

// A tab's settings once its own reads answered; each names the projects and organizations that set it themselves once `overrides`, which can take long, arrived.
const WithOverrides = ({
  overrides,
  asked,
  children,
}: Pick<ConfigTabProps, 'overrides'> & { asked: readonly Asked<unknown>[]; children: ReactNode }): ReactNode => {
  const read = dataOf(overrides.answered);
  return (
    <OverridesContext value={read?.overrides ?? []}>
      <Answers asked={asked}>
        <FailedAnswer {...overrides} />
        <WithFindings findings={read?.findings ?? []}>{children}</WithFindings>
      </Answers>
    </OverridesContext>
  );
};

const useSettings = (client: Api) => useAnswer(configKey('settings', undefined), () => client.GET('/api/settings'));

const AllSettings = ({ client, overrides, field }: ConfigTabProps & { field: string | undefined }): ReactNode => {
  const settings = useSettings(client);
  const read = dataOf(settings.answered);
  return (
    <WithOverrides overrides={overrides} asked={[settings]}>
      {read !== null && <SettingsForm key={field} client={client} read={read} field={field} />}
    </WithOverrides>
  );
};

const FeaturesTab = ({ client, overrides, field }: ConfigTabProps & { field: string | undefined }): ReactNode => {
  const features = useAnswer(configKey('features', undefined), () => client.GET('/api/features'));
  const states = dataOf(features.answered);
  return (
    <WithOverrides overrides={overrides} asked={[features]}>
      {states !== null && <Features key={field} client={client} states={states} field={field} />}
    </WithOverrides>
  );
};

const AgentsTab = ({ client, overrides }: ConfigTabProps): ReactNode => {
  const settings = useSettings(client);
  const agents = useAnswer(configKey('agents', undefined), () => client.GET('/api/agents'));
  const read = dataOf(settings.answered);
  const setup = dataOf(agents.answered);
  return (
    <WithOverrides overrides={overrides} asked={[agents, settings]}>
      {read !== null && setup !== null && <Agents client={client} setup={setup} settings={read} />}
    </WithOverrides>
  );
};

/**
 * Settings, the tab of `tab` open, which reads and writes the user config alone: every setting of cedarloom's config
 * schema; each CedarLoom feature switch from `cedarloom config show --json` grouped by area with a toggle and description;
 * the model of each role; each agent's config against CedarLoom's suggestions; the watcher's shortcuts; each installed
 * extension's settings; below the tabs, the approved extensions' `settings.section` slot. What one project or organization
 * sets has its own page in Projects, where the slot shows too.
 */
export const Settings = ({
  client,
  watched,
  tab,
  field,
}: {
  client: Api;
  watched: WatchedRepos;
  tab: SettingsTab;
  /** The settings key All settings and Features are filtered to, as a link from the command palette names it. */
  field: string | undefined;
}): ReactNode => {
  // Asked for as the view opens, beside the tab's own read.
  const overrides = useAnswer(['overrides'], () => client.GET('/api/settings/overrides'));
  return (
    <Stack gap="xl">
      <ViewTabs
        tabs={SETTINGS_TABS}
        tab={tab}
        name={(one) => text('ui.settings.tab', { tab: one })}
        panels={{
          settings: <AllSettings client={client} overrides={overrides} field={field} />,
          features: <FeaturesTab client={client} overrides={overrides} field={field} />,
          agents: <AgentsTab client={client} overrides={overrides} />,
          config: <Config client={client} />,
          shortcuts: <Shortcuts client={client} watched={watched} />,
          extensions: <ExtensionSettings client={client} />,
        }}
      />
      <ExtensionSlotSection client={client} slot="settings.section" contexts={[{}]} />
    </Stack>
  );
};
