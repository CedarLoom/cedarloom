import './autonomy.css';
import {
  actionChange,
  actionRows,
  autonomyLevel,
  autonomyLevels,
  isBuiltInLevel,
  type JsonValue,
  type SettingField,
  settingFields,
  type SettingsRead,
  type SettingValues,
  withAutonomy,
} from '@cedarloom/core';
import { Anchor, Radio, Stack } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { type AskedChange, ChangeBar, type Said, useAskedChange } from './asked-change.tsx';
import { ActionsForm, actionWords } from './autonomy-actions.tsx';
import { AutonomyReplay } from './autonomy-replay.tsx';
import { APP_REPO_URL } from './github-page.ts';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { OwnLevels, useLevelsChange } from './own-levels.tsx';
import { SettingName } from './setting-name.tsx';
import { valueAt } from './setting-rows.ts';
import { saveSetting } from './setting-change.tsx';

// The steps no level takes from the owner.
const YOURS_URL = `${APP_REPO_URL}/blob/main/docs/watcher/config.md#what-always-stays-yours`;

const levelText = (level: string): string => text('ui.autonomy.level', { level });

const Levels = ({
  title,
  levels,
  picked,
  disabled,
  pick,
}: {
  title: string | undefined;
  levels: readonly string[];
  picked: string;
  disabled: boolean;
  pick: (level: string) => void;
}): ReactNode => (
  <Radio.Group
    label={<SettingName id="autonomy-level" title={title} settingKey="autonomy.level" />}
    // A label sits in a line of its own width, which would leave the heading none.
    labelProps={{ w: '100%' }}
    value={picked}
    onChange={pick}
  >
    <Stack gap="xs" mt="xs">
      {levels.map((level) => (
        <Radio
          key={level}
          value={level}
          disabled={disabled}
          label={levelText(level)}
          description={text('ui.autonomy.level.about', { level: isBuiltInLevel(level) ? level : 'own' })}
        />
      ))}
    </Stack>
  </Radio.Group>
);

const levelWords = ({ value, undo, isAsked }: Said): string =>
  text('ui.autonomy.level.said', {
    said: isAsked ? 'asked' : 'saved',
    undo: String(undo),
    level: levelText(typeof value === 'string' ? value : autonomyLevel({})),
  });

// The level with the place that asks before it is saved, and beside it what it would have done; `shown` is the user config with the picked level.
const LevelForm = ({
  client,
  title,
  user,
  shown,
  change,
  disabled,
}: {
  client: Api;
  title: string | undefined;
  user: SettingValues;
  shown: SettingValues;
  change: AskedChange;
  disabled: boolean;
}): ReactNode => {
  const replayed = change.asked === null ? null : autonomyLevel(shown);
  return (
    <div className="autonomy-level">
      <Stack gap="xs">
        <Levels
          title={title}
          levels={autonomyLevels(user)}
          picked={autonomyLevel(shown)}
          disabled={disabled || change.saving.sending}
          pick={(next) => (next === autonomyLevel(user) ? change.cancel() : change.start(next))}
        />
        <Anchor size="sm" href={YOURS_URL}>
          {text('ui.autonomy.yours')}
        </Anchor>
        <div className="autonomy-bar" aria-live="polite">
          <ChangeBar
            change={change}
            name="autonomy.level"
            words={levelWords}
            hint={text('ui.autonomy.level.hint')}
            isQuiet
          />
        </div>
      </Stack>
      <AutonomyReplay client={client} level={replayed} />
    </div>
  );
};

// A change without its Undo while another one is asked about, so one question is open at a time.
const alone = (change: AskedChange, ...others: AskedChange[]): AskedChange =>
  others.some(({ busy }) => busy) ? { ...change, undo: null } : change;

interface FormProps {
  client: Api;
  read: SettingsRead;
  level: SettingField;
  actions: SettingField;
  levels: SettingField;
}

const useChanges = ({ client, level, actions, levels }: Omit<FormProps, 'read'>) => {
  const queries = useQueryClient();
  const save = (path: string[], value: JsonValue) => saveSetting(client, queries, { path, value, scope: 'user' });
  return {
    level: useAskedChange(client, level, {
      heldIn: ({ user }) => valueAt(user, level.path),
      write: (_over, value) => save(level.path, value),
    }),
    table: useAskedChange(client, actions, {
      heldIn: ({ user }) => valueAt(user, actions.path),
      write: async (over, value) => {
        const change = actionChange(over, value);
        return change === null ? null : save(change.path, change.value);
      },
    }),
    levels: useLevelsChange(client, levels, save),
  };
};

// What each action answers, of the picked level before it is saved.
const ActionsTable = ({
  user,
  shown,
  actions,
  change,
}: {
  user: SettingValues;
  shown: SettingValues;
  actions: SettingField;
  change: ReturnType<typeof useChanges>;
}): ReactNode => (
  <Stack gap="xs">
    <SettingName id="autonomy-actions" title={actions.node.title} settingKey="autonomy.actions" />
    <ActionsForm
      headedBy="autonomy-actions-title"
      keyName="autonomy.actions"
      node={actions.node}
      held={actions.value}
      table={{ rows: actionRows(shown) }}
      notes={autonomyLevels(user).map((one) => actionRows(withAutonomy(shown, { level: one })))}
      of="user"
      disabled={change.level.busy || change.table.busy || change.levels.busy}
      start={change.table.start}
    >
      <div className="autonomy-bar" data-sticky>
        <ChangeBar
          change={alone(change.table, change.level, change.levels)}
          name="autonomy.actions"
          words={(said) => actionWords(true, said)}
          hint={text('ui.autonomy.answer.hint', { preview: String(change.level.busy) })}
        />
      </div>
    </ActionsForm>
  </Stack>
);

const Form = ({ client, read, level, actions, levels, only }: FormProps & { only: readonly string[] }): ReactNode => {
  const user = read.values.user;
  const change = useChanges({ client, level, actions, levels });
  const picked = typeof change.level.value === 'string' ? change.level.value : autonomyLevel({});
  const shown = withAutonomy(user, { level: picked, actions: change.table.value ?? {} });
  return (
    <>
      {only.includes('autonomy.level') && (
        <LevelForm
          client={client}
          title={level.node.title}
          user={user}
          shown={shown}
          change={alone(change.level, change.table, change.levels)}
          disabled={change.table.busy || change.levels.busy}
        />
      )}
      {/* The table also shows what the picked level answers. */}
      {(only.includes('autonomy.level') || only.includes('autonomy.actions')) && (
        <ActionsTable user={user} shown={shown} actions={actions} change={change} />
      )}
      {only.includes('autonomy.levels') && (
        <OwnLevels
          user={user}
          field={levels}
          change={alone(change.levels, change.level, change.table)}
          disabled={change.level.busy || change.table.busy || change.levels.busy}
        />
      )}
      <Overridden settingKey="autonomy" />
    </>
  );
};

/**
 * The autonomy group of the user config: the level, with what each decides alone and asks, what each action answers, of the
 * picked level before it is saved, and the user's own levels. An answer saves alone; each change asks first, as every setting of security
 * and merging does. With `only`, just the settings of these keys, the level with the actions it answers.
 */
export const AutonomyBlock = ({
  client,
  read,
  only = ['autonomy.level', 'autonomy.actions', 'autonomy.levels'],
}: {
  client: Api;
  read: SettingsRead;
  only?: readonly string[];
}): ReactNode => {
  const fields = new Map(settingFields(read, 'user').map((field) => [field.path.join('.'), field]));
  const [level, actions, levels] = ['level', 'actions', 'levels'].map((name) => fields.get(`autonomy.${name}`));
  return level === undefined || actions === undefined || levels === undefined ? null : (
    <Form client={client} read={read} level={level} actions={actions} levels={levels} only={only} />
  );
};
