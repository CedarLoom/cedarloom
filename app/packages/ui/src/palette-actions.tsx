import {
  ConfigScope,
  type FeatureStates,
  type JsonValue,
  type SettingsRead,
  ShownFeature,
  scopeRefusal,
  settingFields,
  settingRefusal,
  type WatcherRuns,
} from '@cedarloom/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { FolderGit2, Play, RefreshCw, Square, Stethoscope, ToggleLeft, UserCheck } from 'lucide-react';
import { type Outcome, outcomeOf } from './action.tsx';
import type { Api } from './api.ts';
import type { PaletteCommand } from './command-palette.ts';
import { configKey } from './config-clone.ts';
import { useFeatureSwitch } from './feature-notice.tsx';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { saveSetting } from './settings-form.tsx';
import { unsureRepos, type WatchedRepos } from './watched-repos.ts';

/** Features and settings each take a command to read: opening the palette again within this reads them no more. */
export const REREAD_MS = 60_000;

// The settings whose values the palette sets: the levels of needsHuman.
const NEEDS_HUMAN = 'needsHuman';

const groupOf = (group: 'actions' | 'repos' | 'features' | 'settings'): string => text('ui.palette.group', { group });

// Stop asks first: it ends the running workers too.
const startStopAction = (client: Api, runs: WatcherRuns | null, queries: QueryClient): PaletteCommand[] => {
  if (runs === null) return [];
  const kind = runs.running ? 'watcher-stop' : 'watcher-start';
  return [
    {
      id: `action:${kind}`,
      label: runs.running ? text('ui.palette.action', { action: 'stop' }) : text('ui.fix.cli', { label: 'start' }),
      group: groupOf('actions'),
      kind: 'action',
      icon: runs.running ? <Square size={16} aria-hidden /> : <Play size={16} aria-hidden />,
      send: {
        ask: runs.running ? text('ui.palette.stop-ask') : null,
        run: async (): Promise<Outcome> => {
          const outcome = await outcomeOf(
            () => client.POST('/api/fix', { body: { kind } }),
            ({ output }) => output,
          );
          await Promise.all([
            queries.invalidateQueries({ queryKey: ['runs'] }),
            queries.invalidateQueries({ queryKey: ['watcher', 'status'] }),
          ]);
          return outcome;
        },
      },
    },
  ];
};

// Poll now, and Run the doctor, which opens Health where the doctor's checks show.
const watcherActions = (client: Api, doctor: () => void): PaletteCommand[] => [
  {
    id: 'action:poll',
    label: text('ui.shortcuts.command', { command: 'poll' }),
    group: groupOf('actions'),
    kind: 'action',
    icon: <RefreshCw size={16} aria-hidden />,
    send: {
      ask: null,
      run: () =>
        outcomeOf(
          () => client.POST('/api/watcher/poll'),
          ({ output }) => output,
        ),
    },
  },
  {
    id: 'action:doctor',
    label: text('ui.palette.action', { action: 'doctor' }),
    group: groupOf('actions'),
    kind: 'action',
    keywords: text('ui.palette.keywords', { link: 'doctor' }),
    icon: <Stethoscope size={16} aria-hidden />,
    navigates: true,
    run: doctor,
  },
];

const repoAction = (client: Api, watched: WatchedRepos, repo: string, command: 'pause' | 'resume'): PaletteCommand => ({
  id: `action:${command}:${repo}`,
  label: text('ui.shortcuts.command-repo', { command, repo }),
  group: groupOf('repos'),
  kind: 'action',
  icon: <FolderGit2 size={16} aria-hidden />,
  send: {
    ask: null,
    run: async (): Promise<Outcome> => {
      const outcome = await outcomeOf(
        () => client.POST(`/api/watcher/${command}`, { body: { repo } }),
        ({ output }) => output,
      );
      if ('shown' in outcome) watched.refresh();
      return outcome;
    },
  },
});

// Pause or Resume of each repository the watcher polls, and its inverse while the list is unsure; the list is read again after a change.
const repoActions = (client: Api, watched: WatchedRepos): PaletteCommand[] => {
  const uncertain = unsureRepos(watched);
  return (dataOf(watched.answered)?.repos ?? []).flatMap(({ repo, paused }) => {
    const primary = paused ? 'resume' : 'pause';
    const commands = uncertain ? ([primary, paused ? 'pause' : 'resume'] as const) : ([primary] as const);
    return commands.map((command) => repoAction(client, watched, repo, command));
  });
};

// The switch of each feature to its other state in the first scope that may make it, as the feature's notice offers it,
// asked first like there.
const featureActions = (
  states: FeatureStates | null,
  switchFeature: ReturnType<typeof useFeatureSwitch>,
): PaletteCommand[] =>
  Object.entries(states?.features ?? {}).flatMap(([feature, state]) => {
    if (state.key === null) return [];
    const on = !state.on;
    const scope = ConfigScope.options.find(
      (option) => states !== null && scopeRefusal(states, feature, option, on) === null,
    );
    if (states === null || scope === undefined) return [];
    return [
      {
        id: `action:feature:${feature}`,
        label: text('ui.palette.feature', { feature, on: String(on) }),
        group: groupOf('features'),
        kind: 'action' as const,
        icon: <ToggleLeft size={16} aria-hidden />,
        send: {
          ask: text('ui.feature.change', { key: state.key, value: String(on), scope, file: states.user }),
          run: async (): Promise<Outcome> => {
            const result = await switchFeature(feature, scope, on);
            if (!result.ok) return { failed: result.message };
            // The findings say what went wrong after the write, as a watcher that was not woken.
            const findings = result.data.findings.map(({ code, params }) => text(code, params));
            return { shown: [text('ui.feature.on', { feature, on: String(on) }), ...findings].join('\n') };
          },
        },
      },
    ];
  });

// Each level of needsHuman a scope may hold but does not, and its removal where it holds one, asked first where the
// setting affects security or merging, as in Settings.
const needsHumanActions = (client: Api, read: SettingsRead | null, queries: QueryClient): PaletteCommand[] =>
  ConfigScope.options.flatMap((scope) => {
    const field =
      read === null ? undefined : settingFields(read, scope).find(({ path }) => path.join('.') === NEEDS_HUMAN);
    // A scope the server would refuse here, as the local and project scopes of the user config alone, offers nothing.
    if (read === null || field === undefined || settingRefusal(read, { path: field.path, scope }) !== null) return [];
    const values: JsonValue[] = [
      ...(field.node.enum ?? []).filter((value) => value !== field.value),
      ...(field.value === undefined ? [] : [null]),
    ];
    return values.map((value) => {
      const removed = String(value === null);
      return {
        id: `action:setting:${scope}:${NEEDS_HUMAN}:${JSON.stringify(value)}`,
        label: text('ui.palette.setting', {
          key: NEEDS_HUMAN,
          value: typeof value === 'string' ? value : JSON.stringify(value),
          removed,
          scope,
        }),
        group: groupOf('settings'),
        kind: 'action' as const,
        icon: <UserCheck size={16} aria-hidden />,
        send: {
          ask:
            field.effects.length === 0
              ? null
              : text('ui.settings.ask', {
                  key: NEEDS_HUMAN,
                  value: JSON.stringify(value),
                  removed,
                  scope,
                  effects: field.effects.join(' '),
                }),
          run: async (): Promise<Outcome> => {
            const failed = await saveSetting(client, queries, { path: field.path, scope, value });
            return failed === null
              ? { shown: text('ui.settings.saved', { key: NEEDS_HUMAN, scope, removed }) }
              : { failed };
          },
        },
      };
    });
  });

/**
 * The palette's actions that change the watcher, its repositories, features and needsHuman, read while the palette is open,
 * and those of them that fit now: Start while the watcher is stopped and a feature's switch on its own view.
 */
export const usePaletteActions = (
  client: Api,
  watched: WatchedRepos,
  opened: boolean,
  path: string,
): { actions: PaletteCommand[]; fitting: PaletteCommand[] } => {
  const queries = useQueryClient();
  const navigate = useNavigate();
  const switchFeature = useFeatureSwitch(client);
  const runs = dataOf(useAnswer<WatcherRuns>(['runs'], null).answered);
  const features = dataOf(
    useAnswer(configKey('features', undefined), opened ? () => client.GET('/api/features') : null, REREAD_MS).answered,
  );
  const settings = dataOf(
    useAnswer(configKey('settings', undefined), opened ? () => client.GET('/api/settings') : null, REREAD_MS).answered,
  );
  const doctor = (): void => {
    void queries.invalidateQueries({ queryKey: ['doctor'] });
    void navigate({ to: '/health' });
  };
  const actions = [
    ...startStopAction(client, runs, queries),
    ...watcherActions(client, doctor),
    ...repoActions(client, watched),
    ...featureActions(features, switchFeature),
    ...needsHumanActions(client, settings, queries),
  ];
  // The view of a feature that is off offers to turn it on.
  const off = ShownFeature.options.find(
    (feature) => path === `/${feature}` && features?.features[feature]?.on === false,
  );
  const fitting = actions.filter(({ id }) => id === 'action:watcher-start' || id === `action:feature:${off ?? ''}`);
  return { actions, fitting };
};
