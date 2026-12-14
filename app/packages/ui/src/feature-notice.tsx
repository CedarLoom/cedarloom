import type { FeatureEnabled, FeatureStates, ShownFeature } from '@cedarloom/core';
import { Box, Button, Code, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { Failed, focused, refusalText, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';

// The layers the user config overrides; a local or project config overrides it.
const UNDER_USER = new Set(['default', 'user']);

type Step = 'off' | 'asked' | 'sending' | { failed: string };

type Change = { client: Api; feature: ShownFeature; changed: (states: FeatureEnabled) => void };

// Enable, which shows the change to the user config at `user` and the commands that make it, then makes it once confirmed.
const Enable = ({ client, feature, changed, user }: Change & { user: string }): ReactNode => {
  const [step, setStep] = useState<Step>('off');
  const key = `features.${feature}`;
  const send = async (): Promise<void> => {
    setStep('sending');
    try {
      const { data, error } = await client.POST('/api/features/enable', { body: { feature } });
      if (data === undefined) {
        setStep({ failed: refusalText(error) });
        return;
      }
      setStep('off');
      changed(data);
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
      <Text>{text('ui.feature.change', { key, file: user })}</Text>
      <details>
        <summary>{text('ui.feature.details')}</summary>
        <Code block>{`cedarloom config set --scope user ${key} true\ncedarloom poll`}</Code>
      </details>
      <Group>
        <Button loading={step === 'sending'} onClick={() => void send()}>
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

// The off feature: what it does and, where the user config decides, Enable; elsewhere the layer that turns it off.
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
        {UNDER_USER.has(layer) ? (
          <Enable {...change} user={states.user} />
        ) : (
          <Text>{text('ui.feature.layer', { layer })}</Text>
        )}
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
 * While a view's feature is off, a notice that says so, what the feature does and what it spends, with Enable: once
 * confirmed, `cedarloom config set --scope user features.<name> true`, then `cedarloom poll`. Without the cedarloom
 * command, which Enable runs, it shows nothing.
 */
export const FeatureNotice = ({ client, feature }: { client: Api; feature: ShownFeature }): ReactNode => {
  const asked = useAnswer(() => client.GET('/api/features'));
  const { answered } = asked;
  if (answered !== null && answered !== 'unreachable' && answered.answer.error?.code === 'command.missing') return null;
  return (
    <Shown {...asked} pending={null} failed={(alert) => <Box mb="xl">{alert}</Box>}>
      {(states) => <Notice client={client} feature={feature} read={states} />}
    </Shown>
  );
};
