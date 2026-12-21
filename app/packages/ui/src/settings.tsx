import { Box, Stack } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Agents } from './agents.tsx';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { CloneContext, cloneQuery, configKey } from './config-clone.ts';
import { Config } from './config.tsx';
import { ExtensionSettings } from './extension-settings.tsx';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { Features } from './features.tsx';
import { dataOf, Load } from './load.tsx';
import { text } from './message.ts';
import { SettingsForm } from './settings-form.tsx';
import { SETTINGS_TABS, type SettingsTab } from './settings-tab.ts';
import { Shortcuts } from './shortcuts.tsx';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';

// The watched repositories with a clone to pick, and none for the user config alone; the picked one by its listed name, as
// the server matches it ignoring case, and one the list no longer names stays, so its refusal shows.
const ClonePick = ({ watched, clone }: { watched: WatchedRepos; clone: string | undefined }): ReactNode => {
  const navigate = useNavigate();
  const search = useSearch({ from: '/settings' });
  const clones = (dataOf(watched.answered)?.repos ?? [])
    .filter((entry) => entry.clone !== null)
    .map(({ repo }) => repo);
  const picked = clones.find((repo) => repo.toLowerCase() === clone?.toLowerCase()) ?? clone ?? '';
  return (
    <Box maw={360}>
      <Choice
        name={text('ui.settings.clone')}
        value={picked}
        values={['', ...(clones.includes(picked) || picked === '' ? clones : [picked, ...clones])]}
        label={(repo) => repo || text('ui.settings.clone-none')}
        choose={(repo) =>
          void navigate({
            to: '/settings',
            search: { ...search, clone: repo || undefined },
          })
        }
      />
    </Box>
  );
};

// A config tab's panel under the repository picker, reading and writing the clone it picks.
const clonedIn =
  (watched: WatchedRepos, clone: string | undefined) =>
  (panel: ReactNode): ReactNode => (
    <CloneContext value={clone}>
      <Stack gap="md">
        <ClonePick watched={watched} clone={clone} />
        {panel}
      </Stack>
    </CloneContext>
  );

// Each tab's panel; the config tabs read and write the clone `clone` picks.
const panelsOf = (client: Api, watched: WatchedRepos, clone: string | undefined, field: string | undefined) => {
  const query = cloneQuery(clone);
  const cloned = clonedIn(watched, clone);
  return {
    settings: cloned(
      <Load queryKey={configKey('settings', clone)} request={() => client.GET('/api/settings', { params: { query } })}>
        {(read) => <SettingsForm key={field} client={client} read={read} field={field} />}
      </Load>,
    ),
    features: cloned(
      <Load queryKey={configKey('features', clone)} request={() => client.GET('/api/features', { params: { query } })}>
        {(states) => <Features client={client} states={states} />}
      </Load>,
    ),
    agents: cloned(<Agents client={client} />),
    config: cloned(<Config client={client} />),
    shortcuts: <Shortcuts client={client} watched={watched} />,
    extensions: <ExtensionSettings client={client} />,
  };
};

/**
 * Settings, the tab of `tab` open: every setting of cedarloom's config schema in a scope; each CedarLoom feature switch from
 * `cedarloom config show --json` grouped by area with a toggle and description; the model of each role; each agent's config
 * against CedarLoom's suggestions; the watcher's shortcuts; each installed extension's settings; below the tabs, the
 * approved extensions' `settings.section` slot. The settings, features, agents and config tabs read and write the local and
 * project configs of the watched repository `clone` picks.
 */
export const Settings = ({
  client,
  watched,
  tab,
  clone,
  field,
}: {
  client: Api;
  watched: WatchedRepos;
  tab: SettingsTab;
  clone: string | undefined;
  /** The settings key All settings is filtered to, as a link from the command palette names it. */
  field: string | undefined;
}): ReactNode => {
  return (
    <Stack gap="xl">
      <ViewTabs
        tabs={SETTINGS_TABS}
        tab={tab}
        name={(one) => text('ui.settings.tab', { tab: one })}
        panels={panelsOf(client, watched, clone, field)}
      />
      <ExtensionSlotSection
        client={client}
        slot="settings.section"
        contexts={[clone === undefined ? {} : { repo: clone }]}
      />
    </Stack>
  );
};
