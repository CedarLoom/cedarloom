import {
  ConfigScope,
  type FeatureStates,
  type FeatureSwitched,
  type ShownFeature,
  scopeRefusal,
} from '@cedarloom/core';
import { Box, Button, Code, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { configKey, useConfigClone } from './config-clone.ts';
import { WithFindings } from './findings.tsx';
import { inTurn } from './in-turn.ts';
import { dataOf, Failed, focused, type Received, received, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { ScopePick } from './scope-pick.tsx';

type Change = { client: Api; feature: string; changed: (states: FeatureSwitched) => void };

// The change to `on` in `scope`, whose user config is at `user`, and the commands that make it.
const Planned = ({
  settingKey,
  on,
  scope,
  user,
}: {
  settingKey: string;
  on: boolean;
  scope: ConfigScope;
  user: string;
}): ReactNode => (
  <>
    <Text>{text('ui.feature.change', { key: settingKey, value: String(on), scope, file: user })}</Text>
    <details>
      <summary>{text('ui.feature.details')}</summary>
      <Code block>{`cedarloom config set --scope ${scope} ${settingKey} ${String(on)}\ncedarloom poll`}</Code>
    </details>
  </>
);

// The confirm button, which makes the change once ready, and Cancel.
const Confirm = ({
  on,
  sending,
  ready,
  send,
  cancel,
}: {
  on: boolean;
  sending: boolean;
  ready: boolean;
  send: () => void;
  cancel: () => void;
}): ReactNode => (
  <Group>
    <Button loading={sending} disabled={!ready} onClick={send}>
      {text('ui.feature.confirm', { on: String(on) })}
    </Button>
    <Button variant="default" disabled={sending} onClick={cancel}>
      {text('ui.feature.cancel')}
    </Button>
  </Group>
);

// Reads the features again in place of the read of them, unless an answer arrived meanwhile; a read that fails keeps the
// features shown, and with them the refusal of a switch.
const useReread = (client: Api) => {
  const queries = useQueryClient();
  const { key, query } = useConfigClone('features');
  return async (): Promise<void> => {
    await queries.cancelQueries({ queryKey: key });
    const since = queries.getQueryState(key)?.dataUpdatedAt;
    const answer = await client.GET('/api/features', { params: { query } });
    if (answer.data !== undefined && queries.getQueryState(key)?.dataUpdatedAt === since)
      queries.setQueryData<Received<FeatureStates>>(key, received(answer));
  };
};

/**
 * Sends a feature switch to `cedarloom config set` via the app server, replaces the cached features with the answer, and
 * rereads them so a slower read never stands over a newer switch. Throws its refusal.
 */
export const useFeatureSwitch = (client: Api) => {
  const queries = useQueryClient();
  const reread = useReread(client);
  const { key, query } = useConfigClone('features');
  return async (feature: string, scope: ConfigScope, on: boolean, part?: string): Promise<FeatureSwitched> => {
    try {
      const answer = await inTurn('settings', () =>
        client.POST('/api/features/switch', {
          params: { query },
          body: { feature, scope, on, ...(part === undefined ? {} : { part }) },
        }),
      );
      const data = accepted(answer);
      // A read that started before the change would answer with the features before it.
      await queries.cancelQueries({ queryKey: key });
      queries.setQueryData<Received<FeatureStates>>(key, { answer: { data, response: answer.response }, kept: null });
      // The switch of a built-in extension adds or removes its views, actions and settings.
      await queries.invalidateQueries({ queryKey: ['extensions'], exact: true });
      void queries.invalidateQueries({ queryKey: ['settings'] });
      return data;
    } finally {
      // A switch that failed after its write changed the features as well.
      void reread();
    }
  };
};

// The change of a feature to `on`: whether it is asked for, and the switch in a scope, after which `changed` gets what it made.
const useSwitch = ({ client, feature, changed }: Change, on: boolean) => {
  const [asked, setAsked] = useState(false);
  const run = useFeatureSwitch(client);
  const switching = useRequest(async (scope: ConfigScope) => {
    const switched = await run(feature, scope, on);
    setAsked(false);
    changed(switched);
  });
  const cancel = (): void => {
    switching.reset();
    setAsked(false);
  };
  return { asked, ask: () => setAsked(true), cancel, switching };
};

// The scope picked for the change of `feature` to `on`, at first the first one it may use, and why a scope may not.
const useScopeChoice = (states: FeatureStates, feature: string, on: boolean) => {
  const refusal = (option: ConfigScope): string | null => {
    const refused = scopeRefusal(states, feature, option, on);
    return refused === null ? null : text(refused.code, refused.params);
  };
  const [scope, setScope] = useState(ConfigScope.options.find((option) => refusal(option) === null) ?? null);
  return { scope, setScope, refusal };
};

// A button named `label` that lets the owner pick the scope in which to turn a feature on or off (`on`), the first one the
// change may use at first, shows the change and the commands that make it, then makes it once confirmed.
const FeatureChange = ({
  client,
  feature,
  on,
  label,
  changed,
  states,
}: Change & { on: boolean; label: string; states: FeatureStates }): ReactNode => {
  const { asked, ask, cancel, switching } = useSwitch({ client, feature, changed }, on);
  const { scope, setScope, refusal } = useScopeChoice(states, feature, on);
  // The refusal of the scope before stands no longer for the one picked.
  const pick = (picked: ConfigScope) => {
    setScope(picked);
    switching.reset();
  };
  if (!asked) {
    return (
      <Button variant="default" onClick={ask}>
        {label}
      </Button>
    );
  }
  return (
    <>
      <ScopePick
        label={text('ui.feature.scopes', { on: String(on) })}
        scope={scope}
        pick={pick}
        refusal={refusal}
        locked={switching.sending}
      />
      {scope !== null && (
        <Planned
          settingKey={states.features[feature]?.key ?? `features.${feature}`}
          on={on}
          scope={scope}
          user={states.user}
        />
      )}
      <Confirm
        on={on}
        sending={switching.sending}
        ready={scope !== null}
        send={() => scope !== null && void switching.send(scope)}
        cancel={cancel}
      />
      {switching.error !== null && <Failed message={switching.error} focus />}
    </>
  );
};

// The off feature: what it does, the layer that turns it off, and Enable.
const Off = ({ states, layer, ...change }: Change & { states: FeatureStates; layer: string }): ReactNode => {
  const { feature } = change;
  const id = `feature-${feature}`;
  return (
    <Paper withBorder radius="md" p="md" mb="xl" role="group" aria-labelledby={id}>
      <Stack gap="xs" align="flex-start">
        <Title order={2} size="h4" id={id}>
          {text('ui.feature.off', { feature })}
        </Title>
        <Text>{text('ui.feature.does', { feature })}</Text>
        <Text>{text('ui.feature.source', { layer })}</Text>
        <FeatureChange {...change} on label={text('ui.feature.enable')} states={states} />
      </Stack>
    </Paper>
  );
};

// While the feature is off, its notice; once the change turned it on, a line that says so and takes the focus from the gone
// button, and the warning of a watcher that was not woken.
const Notice = ({
  client,
  feature,
  states,
}: {
  client: Api;
  feature: ShownFeature;
  states: FeatureStates;
}): ReactNode => {
  const [changed, setChanged] = useState<FeatureSwitched | null>(null);
  // A cedarloom that lists no such feature has nothing to turn on.
  const state = states.features[feature];
  if (state === undefined) return null;
  if (!state.on)
    return <Off client={client} feature={feature} layer={state.layer} states={states} changed={setChanged} />;
  return (
    changed !== null && (
      <Box mb="xl">
        <WithFindings findings={changed.findings}>
          <Text tabIndex={-1} ref={focused}>
            {text('ui.feature.on', { feature, on: 'true' })}
          </Text>
        </WithFindings>
      </Box>
    )
  );
};

/**
 * A view of a feature: a loader until the features are read, then while the feature is off only a notice that says so, what
 * the feature does and what it spends, and the layer that turns it off, with Enable: once confirmed,
 * `cedarloom config set --scope <scope> features.<name> true` in the picked scope, then `cedarloom poll`, and the view in its
 * place. Without the cedarloom command, which Enable runs, or when the features cannot be read, the view as it is.
 */
export const FeatureGate = ({
  client,
  feature,
  children,
}: {
  client: Api;
  feature: ShownFeature;
  children: ReactNode;
}): ReactNode => {
  const asked = useAnswer(configKey('features', undefined), () => client.GET('/api/features'));
  const { answered } = asked;
  const missing = answered !== null && answered !== 'unreachable' && answered.answer.error?.code === 'command.missing';
  const off = dataOf(answered)?.features[feature]?.on === false;
  // The view keeps one place in the tree, so it keeps its state when the notice above it comes or goes.
  return (
    <>
      {!missing && (
        <Shown {...asked} failed={(alert) => <Box mb="xl">{alert}</Box>}>
          {(states) => <Notice client={client} feature={feature} states={states} />}
        </Shown>
      )}
      {answered !== null && !off && children}
    </>
  );
};
