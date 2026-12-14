import {
  ConfigScope,
  type FeatureEnabled,
  type FeatureStates,
  type Refusal,
  type ShownFeature,
  scopeRefusal,
} from '@cedarloom/core';
import { Box, Button, Code, Group, Paper, Radio, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { Failed, focused, type Received, refusalText, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';

type Step = 'off' | 'asked' | 'sending' | { failed: string };

type Change = { client: Api; feature: ShownFeature; changed: (states: FeatureEnabled) => void };

type Refusals = { scope: ConfigScope; refusal: Refusal | null }[];

// The scopes to pick from, each one the feature may not use disabled with its reason.
const Scopes = ({
  refusals,
  scope,
  pick,
  sending,
}: {
  refusals: Refusals;
  scope: ConfigScope | null;
  pick: (scope: ConfigScope) => void;
  sending: boolean;
}): ReactNode => (
  <Radio.Group<ConfigScope> label={text('ui.feature.scopes')} value={scope} onChange={pick}>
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

// The change in `scope`, whose user config is at `user`, and the commands that make it.
const Planned = ({ feature, scope, user }: { feature: ShownFeature; scope: ConfigScope; user: string }): ReactNode => {
  const key = `features.${feature}`;
  return (
    <>
      <Text>{text('ui.feature.change', { key, scope, file: user })}</Text>
      <details>
        <summary>{text('ui.feature.details')}</summary>
        <Code block>{`cedarloom config set --scope ${scope} ${key} true\ncedarloom poll`}</Code>
      </details>
    </>
  );
};

// Enable, which lets the owner pick the scope, the first one the feature may use at first, and shows the change and the
// commands that make it, then makes it once confirmed.
const Enable = ({ client, feature, changed, states }: Change & { states: FeatureStates }): ReactNode => {
  const queries = useQueryClient();
  const [step, setStep] = useState<Step>('off');
  const refusals = ConfigScope.options.map((scope) => ({ scope, refusal: scopeRefusal(states, feature, scope) }));
  const [scope, setScope] = useState(refusals.find(({ refusal }) => refusal === null)?.scope ?? null);
  const send = async (to: ConfigScope): Promise<void> => {
    setStep('sending');
    try {
      const { data, error, response } = await client.POST('/api/features/enable', { body: { feature, scope: to } });
      if (data === undefined) {
        setStep({ failed: refusalText(error) });
        return;
      }
      setStep('off');
      changed(data);
      queries.setQueryData<Received<FeatureStates>>(['features'], { answer: { data, response }, kept: null });
    } catch (error) {
      setStep({ failed: refusalText(undefined) });
      throw error;
    }
  };
  if (step === 'off') {
    return (
      <Button variant="default" onClick={() => setStep('asked')}>
        {text('ui.feature.enable')}
      </Button>
    );
  }
  return (
    <>
      <Scopes refusals={refusals} scope={scope} pick={setScope} sending={step === 'sending'} />
      {scope !== null && <Planned feature={feature} scope={scope} user={states.user} />}
      <Group>
        <Button
          loading={step === 'sending'}
          disabled={scope === null}
          onClick={() => scope !== null && void send(scope)}
        >
          {text('ui.feature.confirm')}
        </Button>
        <Button variant="default" disabled={step === 'sending'} onClick={() => setStep('off')}>
          {text('ui.feature.cancel')}
        </Button>
      </Group>
      {typeof step === 'object' && <Failed message={step.failed} focus />}
    </>
  );
};

// The off feature: what it does, the layer that turns it off, and Enable.
const Off = ({ states, ...change }: Change & { states: FeatureStates }): ReactNode => {
  const { feature } = change;
  const id = `feature-${feature}`;
  const { layer } = states.features[feature];
  return (
    <Paper withBorder radius="md" p="md" mb="xl" role="group" aria-labelledby={id}>
      <Stack gap="xs" align="flex-start">
        <Title order={2} size="h4" id={id}>
          {text('ui.feature.off', { feature })}
        </Title>
        <Text>{text('ui.feature.does', { feature })}</Text>
        <Text>{text('ui.feature.source', { layer })}</Text>
        <Enable {...change} states={states} />
      </Stack>
    </Paper>
  );
};

// Nothing while the feature is on; once the change turned it on, a line that says so and takes the focus from the gone button,
// and the warning of a watcher that was not woken.
const Notice = ({ client, feature, read }: { client: Api; feature: ShownFeature; read: FeatureStates }): ReactNode => {
  const [changed, setChanged] = useState<FeatureEnabled | null>(null);
  const states = changed ?? read;
  if (!states.features[feature].on)
    return <Off client={client} feature={feature} states={states} changed={setChanged} />;
  return (
    changed !== null && (
      <Box mb="xl">
        <WithFindings findings={changed.findings}>
          <Text tabIndex={-1} ref={focused}>
            {text('ui.feature.on', { feature })}
          </Text>
        </WithFindings>
      </Box>
    )
  );
};

/**
 * While a view's feature is off, a notice that says so, what the feature does and what it spends, and the layer that turns it
 * off, with Enable: once confirmed, `cedarloom config set --scope <scope> features.<name> true` in the picked scope, then
 * `cedarloom poll`. Without the cedarloom command, which Enable runs, it shows nothing.
 */
export const FeatureNotice = ({ client, feature }: { client: Api; feature: ShownFeature }): ReactNode => {
  const asked = useAnswer(['features'], () => client.GET('/api/features'));
  const { answered } = asked;
  if (answered !== null && answered !== 'unreachable' && answered.answer.error?.code === 'command.missing') return null;
  return (
    <Shown {...asked} pending={null} failed={(alert) => <Box mb="xl">{alert}</Box>}>
      {(states) => <Notice client={client} feature={feature} read={states} />}
    </Shown>
  );
};
