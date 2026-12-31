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
  WorkMode,
} from '@cedarloom/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { FolderGit2, Play, RefreshCw, RotateCw, Square, Stethoscope, ToggleLeft, UserCheck } from 'lucide-react';
import { type Outcome, outcomeOf } from './action.tsx';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import type { PaletteCommand } from './command-palette.ts';
import { configKey } from './config-clone.ts';
import { useFeatureSwitch } from './feature-notice.tsx';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { saveSetting } from './setting-change.tsx';
import { askedWords } from './setting-question.tsx';
import { type Loosening, loosening } from './setting-rank.ts';
import { backFrom, valueAt } from './setting-rows.ts';
import { unsureRepos, type WatchedRepos } from './watched-repos.ts';

/** Features and settings each take a command to read: opening the palette again within this reads them no more. */
export const REREAD_MS = 60_000;

// The setting whose values the palette sets: the level of autonomy.
const LEVEL = 'autonomy.level';

const groupOf = (group: 'actions' | 'modes' | 'features' | 'settings'): string => text('ui.palette.group', { group });

// Restart keeps the workers running, so it asks nothing. A read-only app offers none.
const restartAction = (client: Api, runs: WatcherRuns | null, queries: QueryClient): PaletteCommand[] =>
  runs?.running !== true
    ? []
    : [
        {
          id: 'action:watcher-restart',
          label: text('ui.palette.action', { action: 'restart' }),
          group: groupOf('actions'),
          kind: 'action',
          icon: <RotateCw size={16} aria-hidden />,
          send: {
            ask: null,
            run: async (): Promise<Outcome> => {
              const outcome = await outcomeOf(
                () => client.POST('/api/fix', { body: { kind: 'watcher-restart' } }),
                ({ output }) => `${text('ui.watcher.restart', { done: 'true' })}\n${output}`,
              );
              await queries.invalidateQueries({ queryKey: ['runs'] });
              return outcome;
            },
          },
        },
      ];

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

// Poll now, and Run the doctor, which shows the checks it read anew.
const watcherActions = (client: Api, queries: QueryClient): PaletteCommand[] => [
  {
    id: 'action:poll',
    label: text('ui.palette.command', { command: 'poll' }),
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
    send: {
      ask: null,
      run: async (): Promise<Outcome> => {
        const outcome = await outcomeOf(
          () => client.POST('/api/setup/again'),
          ({ checks }) =>
            checks.map((check) => `${text('ui.doctor.status', { status: check.status })}: ${check.text}`).join('\n'),
        );
        await queries.invalidateQueries({ queryKey: ['setup'] });
        return outcome;
      },
    },
  },
];

const repoAction = (client: Api, watched: WatchedRepos, repo: string, mode: WorkMode): PaletteCommand => ({
  id: `action:mode:${mode}:${repo}`,
  label: text('ui.work-mode.set', { mode, repo }),
  group: groupOf('modes'),
  kind: 'action',
  icon: <FolderGit2 size={16} aria-hidden />,
  send: {
    ask: null,
    run: async (): Promise<Outcome> => {
      const outcome = await outcomeOf(
        () => client.POST('/api/watcher/mode', { body: { repo, workMode: mode } }),
        ({ output }) => output,
      );
      if ('shown' in outcome) watched.refresh();
      return outcome;
    },
  },
});

// Each mode a repository the watcher polls is not in, and also the listed one while the list is unsure; the list is read again after a change.
const repoActions = (client: Api, watched: WatchedRepos): PaletteCommand[] => {
  const uncertain = unsureRepos(watched);
  return (dataOf(watched.answered)?.repos ?? []).flatMap(({ repo, workMode }) =>
    WorkMode.options
      .filter((other) => uncertain || other !== workMode)
      .map((other) => repoAction(client, watched, repo, other)),
  );
};

// What the palette asks before a change that `loosens`, null for a stricter one, which runs at once.
const askOf = (
  field: Parameters<typeof askedWords>[0],
  scope: ConfigScope,
  change: { from: JsonValue; to: JsonValue; loosens: Loosening | null },
): string | null => {
  if (change.loosens === null) return null;
  const { title, about } = askedWords(field, scope, { ...change, loosens: change.loosens });
  return `${title} ${about}`;
};

// The switch of each feature to its other state in the first scope that may make it, asked first where that is looser.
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
    const path = state.key.split('.');
    const loosens = loosening({ path, effects: state.effects }, state.on, on);
    return [
      {
        id: `action:feature:${feature}`,
        label: text('ui.palette.feature', { feature, on: String(on) }),
        group: groupOf('features'),
        kind: 'action' as const,
        icon: <ToggleLeft size={16} aria-hidden />,
        send: {
          ask: askOf({ name: feature, path }, scope, { from: state.on, to: on, loosens }),
          run: async (): Promise<Outcome> => {
            const switched = await switchFeature(feature, scope, on);
            // The findings say what went wrong after the write, as a watcher that was not woken.
            const findings = switched.findings.map(({ code, params }) => text(code, params));
            return { shown: [text('ui.feature.on', { feature, on: String(on) }), ...findings].join('\n') };
          },
        },
      },
    ];
  });

// Each level of autonomy a scope may hold but does not, and its removal where it holds one, asked first where that
// is looser, as in Settings.
const levelActions = (client: Api, read: SettingsRead | null, queries: QueryClient): PaletteCommand[] =>
  ConfigScope.options.flatMap((scope) => {
    const field = read === null ? undefined : settingFields(read, scope).find(({ path }) => path.join('.') === LEVEL);
    // A scope the server would refuse here, as the local and project scopes of the user config alone, offers nothing.
    if (read === null || field === undefined || settingRefusal(read, { path: field.path, scope }) !== null) return [];
    const values: JsonValue[] = [
      ...(field.node.enum ?? field.node.anyOf?.flatMap((form) => form.enum ?? []) ?? []).filter(
        (value) => value !== field.value,
      ),
      ...(field.value === undefined ? [] : [null]),
    ];
    const applies = backFrom(read, scope, field.path, undefined).value ?? 'none';
    const levels = valueAt(read.values.user, ['autonomy', 'levels']);
    return values.map((value) => {
      const removed = String(value === null);
      const [from, to] = [field.value ?? applies, value ?? applies];
      return {
        id: `action:setting:${scope}:${LEVEL}:${JSON.stringify(value)}`,
        label: text('ui.palette.setting', {
          key: LEVEL,
          value: typeof value === 'string' ? value : JSON.stringify(value),
          removed,
          scope,
        }),
        group: groupOf('settings'),
        kind: 'action' as const,
        icon: <UserCheck size={16} aria-hidden />,
        send: {
          ask: askOf({ name: field.node.title ?? LEVEL, path: field.path }, scope, {
            from,
            to,
            loosens: loosening(field, from, to, levels),
          }),
          run: async (): Promise<Outcome> => {
            const failed = await saveSetting(client, queries, { path: field.path, scope, value });
            return failed === null ? { shown: text('ui.settings.saved', { key: LEVEL, scope, removed }) } : { failed };
          },
        },
      };
    });
  });

/**
 * The palette's actions that change the watcher, its repositories, features and level of autonomy, read while the palette is open,
 * and those of them that fit now: Start while the watcher is stopped and a feature's switch on its own view.
 */
export const usePaletteActions = (
  client: Api,
  watched: WatchedRepos,
  opened: boolean,
  path: string,
): { actions: PaletteCommand[]; fitting: PaletteCommand[] } => {
  const queries = useQueryClient();
  const readOnly = useReadOnly();
  const switchFeature = useFeatureSwitch(client);
  const runs = dataOf(useAnswer<WatcherRuns>(['runs'], null).answered);
  const features = dataOf(
    useAnswer(configKey('features', undefined), opened ? () => client.GET('/api/features') : null, REREAD_MS).answered,
  );
  const settings = dataOf(
    useAnswer(configKey('settings', undefined), opened ? () => client.GET('/api/settings') : null, REREAD_MS).answered,
  );
  const actions = [
    ...startStopAction(client, runs, queries),
    ...(readOnly ? [] : restartAction(client, runs, queries)),
    ...watcherActions(client, queries),
    ...repoActions(client, watched),
    ...featureActions(features, switchFeature),
    ...levelActions(client, settings, queries),
  ];
  // The view of a feature that is off offers to turn it on.
  const off = ShownFeature.options.find(
    (feature) => path === `/${feature}` && features?.features[feature]?.on === false,
  );
  const fitting = actions.filter(({ id }) => id === 'action:watcher-start' || id === `action:feature:${off ?? ''}`);
  return { actions, fitting };
};
