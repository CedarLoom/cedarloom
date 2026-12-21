import {
  ConfigScope,
  type FeatureStates,
  type FeatureSwitched,
  type Refusal,
  type ShownFeature,
  scopeRefusal,
} from '@cedarloom/core';
import { Box, Button, Code, Group, Paper, Radio, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { configKey, useConfigClone } from './config-clone.ts';
import { WithFindings } from './findings.tsx';
import { dataOf, Failed, focused, type Received, received, refusalText, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';

type Step = 'off' | 'asked' | 'sending' | { failed: string };

type Change = { client: Api; feature: string; changed: (states: FeatureSwitched) => void };

type Refusals = { scope: ConfigScope; refusal: Refusal | null }[];

// The scopes to pick from, each one the feature may not use disabled with its reason.
const Scopes = ({
  refusals,
  scope,
  pick,
  sending,
  on,
}: {
  refusals: Refusals;
  scope: ConfigScope | null;
  pick: (scope: ConfigScope) => void;
  sending: boolean;
  on: boolean;
}): ReactNode => (
  <Radio.Group<ConfigScope> label={text('ui.feature.scopes', { on: String(on) })} value={scope} onChange={pick}>
    <Stack gap="xs" mt="xs">
      {refusals.map(({ scope: option, refusal }) => (
        <Radio
          key={option}
          value={option}
          label={text('ui.feature.scope', { scope: option })}
          disabled={refusal !== null || sending}
          description={refusal === null ? undefined : text(refusal.code, refusal.params)}
        />
      ))}
    </Stack>
  </Radio.Group>
);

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
 * rereads them so a slower read never stands over a newer switch.
 */
export const useFeatureSwitch = (client: Api) => {
  const queries = useQueryClient();
  const reread = useReread(client);
  const { key, query } = useConfigClone('features');
  return async (
    feature: string,
    scope: ConfigScope,
    on: boolean,
    part?: string,
  ): Promise<{ ok: true; data: FeatureSwitched } | { ok: false; message: string }> => {
    try {
      const { data, error, response } = await client.POST('/api/features/switch', {
        params: { query },
        body: { feature, scope, on, ...(part === undefined ? {} : { part }) },
      });
      if (data === undefined) return { ok: false, message: refusalText(error) };
      // A read that started before the change would answer with the features before it.
      await queries.cancelQueries({ queryKey: key });
      queries.setQueryData<Received<FeatureStates>>(key, { answer: { data, response }, kept: null });
      return { ok: true, data };
    } catch (error) {
      reportError(error);
      return { ok: false, message: refusalText(undefined) };
    } finally {
      // A switch that failed after its write changed the features as well.
      void reread();
    }
  };
};

// Sends the change to `on` in a scope, stepping `step` through it.
const useSwitch = ({ client, feature, changed }: Change, on: boolean, step: (step: Step) => void) => {
  const run = useFeatureSwitch(client);
  return async (scope: ConfigScope): Promise<void> => {
    step('sending');
    const result = await run(feature, scope, on);
    if (!result.ok) {
      step({ failed: result.message });
      return;
    }
    step('off');
    changed(result.data);
  };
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
  const [step, setStep] = useState<Step>('off');
  const send = useSwitch({ client, feature, changed }, on, setStep);
  const refusals = ConfigScope.options.map((scope) => ({ scope, refusal: scopeRefusal(states, feature, scope, on) }));
  const [scope, setScope] = useState(refusals.find(({ refusal }) => refusal === null)?.scope ?? null);
  // The refusal of the scope before stands no longer for the one picked.
  const pick = (picked: ConfigScope) => {
    setScope(picked);
    setStep((now) => (typeof now === 'object' ? 'asked' : now));
  };
  if (step === 'off') {
    return (
      <Button variant="default" onClick={() => setStep('asked')}>
        {label}
      </Button>
    );
  }
  return (
    <>
      <Scopes refusals={refusals} scope={scope} pick={pick} sending={step === 'sending'} on={on} />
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
        sending={step === 'sending'}
        ready={scope !== null}
        send={() => scope !== null && void send(scope)}
        cancel={() => setStep('off')}
      />
      {typeof step === 'object' && <Failed message={step.failed} focus />}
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
