import { Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { Agents } from './agents.tsx';
import type { Api } from './api.ts';
import { AutonomyBlock } from './autonomy.tsx';
import { BranchRules } from './branch-rules.tsx';
import { configKey } from './config-clone.ts';
import { Config } from './config.tsx';
import { Display } from './display.tsx';
import { EntryActions } from './entry-actions.tsx';
import { ExtensionSettings } from './extension-settings.tsx';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { Features } from './features.tsx';
import { GuardRules } from './guards.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { WithFindings } from './findings.tsx';
import { Answers, type Asked, dataOf, FailedAnswer, useAnswer } from './load.tsx';
import type { components } from './openapi.d.ts';
import { OverridesContext } from './overridden.tsx';
import { ReviewGroup } from './review-group.tsx';
import { SettingsForm } from './settings-form.tsx';
import { OneUndo } from './said.tsx';
import type { GuardsSearch, SettingsSearch } from './view-search.ts';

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

const AllSettings = ({
  client,
  overrides,
  field,
  watched,
}: ConfigTabProps & { field: string | undefined; watched: WatchedRepos }): ReactNode => {
  const settings = useSettings(client);
  const read = dataOf(settings.answered);
  const repos = dataOf(watched.answered)?.repos.map(({ repo }) => repo) ?? [];
  return (
    <WithOverrides overrides={overrides} asked={[settings]}>
      {/* The branch rules start with the projects, so nothing moves once those are read. */}
      {read !== null && watched.answered !== null && (
        <SettingsForm
          key={field}
          client={client}
          read={read}
          field={field}
          blocks={{ autonomy: <AutonomyBlock client={client} read={read} /> }}
          frames={{
            flow: (group) => <ReviewGroup client={client} read={read} {...group} />,
            branchRules: ({ fields, rowsOf }) => (
              <BranchRules client={client} repos={repos}>
                {rowsOf(fields)}
              </BranchRules>
            ),
          }}
          actionsOf={(one) => <EntryActions client={client} read={read} field={one} />}
        />
      )}
    </WithOverrides>
  );
};

const FeaturesTab = ({ client, overrides, field }: ConfigTabProps & { field: string | undefined }): ReactNode => {
  const features = useAnswer(configKey('features', undefined), () => client.GET('/api/features'));
  const settings = useSettings(client);
  const states = dataOf(features.answered);
  const read = dataOf(settings.answered);
  return (
    <WithOverrides overrides={overrides} asked={[features, settings]}>
      {states !== null && <Features key={field} client={client} states={states} read={read} field={field} />}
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

// A failed read of the overrides says so below the rules, so none of them moves.
const GuardsTab = ({ client, overrides, search }: ConfigTabProps & { search: GuardsSearch }): ReactNode => {
  const read = dataOf(overrides.answered);
  return (
    <OverridesContext value={read?.overrides ?? []}>
      <WithFindings findings={read?.findings ?? []}>
        <GuardRules client={client} search={search} />
        <FailedAnswer {...overrides} />
      </WithFindings>
    </OverridesContext>
  );
};

/**
 * Settings as its tab `tab` shows it, which reads and writes the user config alone: every setting of cedarloom's config
 * schema; each CedarLoom feature switch from `cedarloom config show --json` grouped by area with a toggle and description;
 * the model of each role; the guard's rules and the rule texts; each agent's config against CedarLoom's suggestions; each installed
 * extension's settings; the theme and how usage shows; below them, the approved extensions' `settings.section` slot. What one project or organization
 * sets has its own page in Projects, where the slot shows too.
 */
export const Settings = ({
  client,
  watched,
  tab,
  field,
  guards,
}: {
  client: Api;
  watched: WatchedRepos;
  tab: SettingsSearch['tab'];
  /** The settings key All settings and Features are filtered to, as a link from the command palette names it. */
  field: string | undefined;
  guards: GuardsSearch;
}): ReactNode => {
  // Asked for as the view opens, beside the tab's own read.
  const overrides = useAnswer(['overrides'], () => client.GET('/api/settings/overrides'));
  const config = { client, overrides };
  const panels = {
    all: <AllSettings {...config} field={field} watched={watched} />,
    features: <FeaturesTab {...config} field={field} />,
    agents: <AgentsTab {...config} />,
    guards: <GuardsTab {...config} search={guards} />,
    config: <Config client={client} />,
    extensions: <ExtensionSettings client={client} />,
    display: <Display />,
  };
  return (
    <Stack gap="xl">
      <OneUndo>{panels[tab ?? 'all']}</OneUndo>
      <ExtensionSlotSection client={client} slot="settings.section" contexts={[{}]} />
    </Stack>
  );
};
