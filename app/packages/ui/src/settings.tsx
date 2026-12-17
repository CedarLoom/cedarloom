import type { ReactNode } from 'react';
import { Agents } from './agents.tsx';
import type { Api } from './api.ts';
import { Config } from './config.tsx';
import { ExtensionSettings } from './extension-settings.tsx';
import { Features } from './features.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { SettingsForm } from './settings-form.tsx';
import { SETTINGS_TABS, type SettingsTab } from './settings-tab.ts';
import { Shortcuts } from './shortcuts.tsx';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';

/**
 * Settings, the tab of `tab` open: every setting of cedarloom's config schema in a scope; each CedarLoom feature switch from
 * `cedarloom config show --json` grouped by area with a toggle and description; the model of each role; each agent's config
 * against CedarLoom's suggestions; the watcher's shortcuts; each installed extension's settings.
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
  /** The settings key All settings is filtered to, as a link from the command palette names it. */
  field: string | undefined;
}): ReactNode => {
  return (
    <ViewTabs
      tabs={SETTINGS_TABS}
      tab={tab}
      name={(one) => text('ui.settings.tab', { tab: one })}
      panels={{
        settings: (
          <Load queryKey={['settings']} request={() => client.GET('/api/settings')}>
            {(read) => <SettingsForm key={field} client={client} read={read} field={field} />}
          </Load>
        ),
        features: (
          <Load queryKey={['features']} request={() => client.GET('/api/features')}>
            {(states) => <Features client={client} states={states} />}
          </Load>
        ),
        agents: <Agents client={client} />,
        config: <Config client={client} />,
        shortcuts: <Shortcuts client={client} watched={watched} />,
        extensions: <ExtensionSettings client={client} />,
      }}
    />
  );
};
