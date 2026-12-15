import type { FeatureStates, FeatureSwitched } from '@cedarloom/core';
import { Code, Group, Paper, Stack, Tabs, Text, Title } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { Agents } from './agents.tsx';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Config } from './config.tsx';
import { FeatureChange } from './feature-notice.tsx';
import { WithFindings } from './findings.tsx';
import { focused, Load } from './load.tsx';
import { text } from './message.ts';
import type { ScopeSearch } from './repo-filter.ts';
import { SettingsForm } from './settings-form.tsx';
import { isSettingsTab, SETTINGS_TABS, type SettingsTab } from './settings-tab.ts';

type State = FeatureStates['features'][string];

// The warnings of a change and its count, which tells each change apart from the one before.
type Changed = { findings: FeatureSwitched['findings']; count: number };

// A feature's name as the heading `id`, its state, model use and what else it affects as badges, then its default and the
// layer that sets it.
const Head = ({ id, feature, state }: { id: string; feature: string; state: State }): ReactNode => {
  return (
    <>
      <Group gap="sm">
        <Title order={2} size="h4" id={id}>
          <Code fz="inherit">{feature}</Code>
        </Title>
        <StatusBadge kind="feature" status={state.on ? 'on' : 'off'}>
          {text('ui.settings.state', { on: String(state.on) })}
        </StatusBadge>
        {state.model && (
          <StatusBadge kind="feature" status="model">
            {text('ui.settings.model')}
          </StatusBadge>
        )}
        {state.effects.map((effect) => (
          <StatusBadge key={effect} kind="feature" status={effect}>
            {text('ui.settings.effect', { effect })}
          </StatusBadge>
        ))}
      </Group>
      <Text>{text('ui.settings.source', { default: String(state.default), layer: state.layer })}</Text>
    </>
  );
};

// A feature switch: its state, default, the layer that decides it, its model use and what else it affects, then the change to
// the other state, or the line of a change it made, which takes the focus from the gone form.
const Feature = ({
  client,
  feature,
  states,
  changed,
  change,
}: {
  client: Api;
  feature: string;
  states: FeatureStates;
  changed: Changed | null;
  change: (states: FeatureSwitched) => void;
}): ReactNode => {
  const state = states.features[feature];
  if (state === undefined) return null;
  const id = `setting-${feature}`;
  const on = String(state.on);
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={id}>
      <Stack gap="xs" align="flex-start">
        <Head id={id} feature={feature} state={state} />
        {changed !== null && (
          <WithFindings findings={changed.findings}>
            {/* A new key after each change mounts the line again, so it takes the focus again. */}
            <Text key={changed.count} tabIndex={-1} ref={focused}>
              {text('ui.feature.on', { feature, on })}
            </Text>
          </WithFindings>
        )}
        {/* A new key after each change starts the form afresh, closed, for the other state. */}
        <FeatureChange
          key={on}
          client={client}
          feature={feature}
          on={!state.on}
          label={text('ui.settings.switch', { feature, on: String(!state.on) })}
          states={states}
          changed={change}
        />
      </Stack>
    </Paper>
  );
};

// Each feature switch of `cedarloom config show`, in its order, with the warnings of the one the last change switched; the
// change answers the features after it, which replace the read.
const Features = ({ client, states }: { client: Api; states: FeatureStates }): ReactNode => {
  const [changed, setChanged] = useState<(Changed & { feature: string }) | null>(null);
  return (
    <Stack>
      <Text>{text('ui.settings.intro')}</Text>
      {Object.keys(states.features).map((feature) => (
        <Feature
          key={feature}
          client={client}
          feature={feature}
          states={states}
          changed={changed?.feature === feature ? changed : null}
          change={({ findings }) => setChanged((now) => ({ feature, findings, count: (now?.count ?? 0) + 1 }))}
        />
      ))}
    </Stack>
  );
};

/**
 * Settings, the tab of `tab` open: every setting of cedarloom's config schema in a scope; each CedarLoom feature switch from
 * `cedarloom config show --json` with its state, default, the config layer that decides it, whether it calls a model and
 * what else it affects, and the change to its other state; the model of each role; each agent's config against CedarLoom's
 * suggestions.
 */
export const Settings = ({ client, tab }: { client: Api; tab: SettingsTab }): ReactNode => {
  const navigate = useNavigate({ from: '/settings' });
  return (
    <Tabs
      value={tab ?? 'settings'}
      keepMounted={false}
      onChange={(value) =>
        void navigate({
          search: (prev: ScopeSearch & { tab?: SettingsTab }) => ({
            ...prev,
            tab: isSettingsTab(value) ? value : undefined,
          }),
        })
      }
    >
      <Tabs.List mb="md">
        {SETTINGS_TABS.map((one) => (
          <Tabs.Tab key={one} value={one}>
            {text('ui.settings.tab', { tab: one })}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      <Tabs.Panel value="settings">
        <Load queryKey={['settings']} request={() => client.GET('/api/settings')}>
          {(read) => <SettingsForm client={client} read={read} />}
        </Load>
      </Tabs.Panel>
      <Tabs.Panel value="features">
        <Load queryKey={['features']} request={() => client.GET('/api/features')}>
          {(states) => <Features client={client} states={states} />}
        </Load>
      </Tabs.Panel>
      <Tabs.Panel value="agents">
        <Agents client={client} />
      </Tabs.Panel>
      <Tabs.Panel value="config">
        <Config client={client} />
      </Tabs.Panel>
    </Tabs>
  );
};
