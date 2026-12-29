import type { ConfigScope, FeatureStates, FeatureSwitched, ShownFeature } from '@cedarloom/core';
import { Box, Button, Paper, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { configKey, useConfigClone } from './config-clone.ts';
import { inTurn } from './in-turn.ts';
import { dataOf, type Received, received, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { accepted } from './request.ts';
import { settingAt } from './settings-topics.ts';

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

// While the feature is off: what it does, the layer that turns it off, and the way to its switch in Settings.
const Notice = ({ feature, states }: { feature: ShownFeature; states: FeatureStates }): ReactNode => {
  // A cedarloom that lists no such feature has nothing to turn on.
  const state = states.features[feature];
  if (state === undefined || state.on) return null;
  const id = `feature-${feature}`;
  return (
    <Paper withBorder radius="md" p="md" mb="xl" role="group" aria-labelledby={id}>
      <Stack gap="xs" align="flex-start">
        <Title order={2} size="h4" id={id}>
          {text('ui.feature.off', { feature })}
        </Title>
        <Text>{text('ui.feature.does', { feature })}</Text>
        <Text>{text('ui.feature.source', { layer: state.layer })}</Text>
        <Button variant="default" renderRoot={(props) => <Link {...settingAt(`features.${feature}`)} {...props} />}>
          {text('ui.feature.enable')}
        </Button>
      </Stack>
    </Paper>
  );
};

/**
 * A view of a feature: a loader until the features are read, then while the feature is off only a notice that says so, what
 * the feature does and what it spends, and the layer that turns it off, with a link to its switch in Settings. When the
 * features cannot be read, or without the cedarloom command, the view as it is.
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
          {(states) => <Notice feature={feature} states={states} />}
        </Shown>
      )}
      {answered !== null && !off && children}
    </>
  );
};
