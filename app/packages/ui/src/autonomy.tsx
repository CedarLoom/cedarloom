import './autonomy.css';
import {
  actionChange,
  actionRows,
  autonomyLevel,
  autonomyLevels,
  cellAnswers,
  isBuiltInLevel,
  type JsonValue,
  levelDisorder,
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
import { type AskedChange, AskedChangeQuestion, ChangeBar, type Said, useAskedChange } from './asked-change.tsx';
import { ActionsForm, actionWords, askedRow } from './autonomy-actions.tsx';
import { AutonomyReplay, LevelCount } from './autonomy-replay.tsx';
import { APP_REPO_URL } from './github-page.ts';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { OwnLevels, useLevelsChange } from './own-levels.tsx';
import { SettingName } from './setting-name.tsx';
import { valueAt } from './setting-rows.ts';
import { type Rate, saveSetting } from './setting-change.tsx';
import { AskedValues } from './setting-question.tsx';
import { looserAnswers } from './setting-rank.ts';

// The steps no level takes from the owner.
const YOURS_URL = `${APP_REPO_URL}/blob/main/docs/watcher/config.md#what-always-stays-yours`;

const levelText = (level: string): string => text('ui.autonomy.level', { level });

const Levels = ({
  title,
  levels,
  picked,
  asked,
  disabled,
  pick,
}: {
  title: string | undefined;
  levels: readonly string[];
  picked: string;
  /** The level that is asked about, while `picked` stays chosen. */
  asked: string | null;
  disabled: boolean;
  /** Runs for the chosen level too, which takes a question back. */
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
          data-asked={level === asked || undefined}
          onClick={() => level === picked && pick(level)}
          label={levelText(level)}
          description={text('ui.autonomy.level.about', { level: isBuiltInLevel(level) ? level : 'own' })}
        />
      ))}
    </Stack>
  </Radio.Group>
);

// Why the user config cannot take the level it holds, null where it can.
const levelProblem = (user: SettingValues): string | null => {
  const found = levelDisorder(user);
  return found === null
    ? null
    : text('ui.autonomy.level.blocked', {
        action: found.title,
        lower: text('ui.agents.risk', { risk: found.lower }),
        higher: text('ui.agents.risk', { risk: found.higher }),
        at: found.of === null ? 'all' : 'entry',
        of: found.of ?? '',
      });
};

// The user config with its level set to `level`, or taken out by null.
const withLevel = (user: SettingValues, level: JsonValue): SettingValues =>
  withAutonomy(user, { level: typeof level === 'string' ? level : autonomyLevel({}) });

const levelWords = ({ value, undo, isAsked }: Said): string =>
  text('ui.autonomy.level.said', {
    said: isAsked ? 'asked' : 'saved',
    undo: String(undo),
    level: levelText(typeof value === 'string' ? value : autonomyLevel({})),
  });

// The level with its question, and beside it what the level that is asked about would have done.
const LevelForm = ({
  client,
  title,
  user,
  picked,
  change,
  disabled,
}: {
  client: Api;
  title: string | undefined;
  user: SettingValues;
  picked: string;
  change: AskedChange;
  disabled: boolean;
}): ReactNode => {
  const asked = change.asked === null ? null : autonomyLevel(withLevel(user, change.asked.value));
  return (
    <div className="autonomy-level">
      <Stack gap="xs" className="asked-at">
        <Levels
          title={title}
          levels={autonomyLevels(user)}
          picked={picked}
          asked={asked}
          disabled={disabled || change.saving.sending}
          pick={(next) => (next === picked ? change.asked !== null && change.cancel() : change.start(next))}
        />
        <Anchor size="sm" href={YOURS_URL}>
          {text('ui.autonomy.yours')}
        </Anchor>
        <ChangeBar change={change} name="autonomy.level" words={levelWords} hint={text('ui.autonomy.level.hint')} />
        {asked !== null && (
          <AskedChangeQuestion
            key={asked}
            change={change}
            words={levelWords}
            values={<AskedValues from={levelText(picked)} to={[levelText(asked)]} />}
            staysOut
          >
            <LevelCount client={client} path={['autonomy', 'level']} level={asked} />
          </AskedChangeQuestion>
        )}
      </Stack>
      <AutonomyReplay client={client} level={asked} />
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

// What a change loosens of the user config `shownWith` it. One that cannot be made asks nothing: its write says why.
const rateOf =
  (why: 'level' | 'answers', shownWith: (value: JsonValue) => SettingValues): Rate =>
  (from, to) =>
    levelProblem(shownWith(to)) === null
      ? looserAnswers(why, actionRows(shownWith(from)), actionRows(shownWith(to)))
      : null;

const tableWords = (said: Said): string => actionWords(true, said);

const useChanges = ({ client, read, level, actions, levels }: FormProps) => {
  const queries = useQueryClient();
  const { user } = read.values;
  const save = (path: string[], value: JsonValue) => saveSetting(client, queries, { path, value, scope: 'user' });
  const withActions = (held: JsonValue): SettingValues => withAutonomy(user, { actions: held ?? {} });
  return {
    level: useAskedChange(client, level, {
      heldIn: (values) => valueAt(values.user, level.path),
      write: async (_over, value) => levelProblem(withLevel(user, value)) ?? save(level.path, value),
      rate: rateOf('level', (value) => withLevel(user, value)),
    }),
    table: useAskedChange(client, actions, {
      heldIn: (values) => valueAt(values.user, actions.path),
      write: async (over, value) => {
        const problem = levelProblem(withActions(value));
        const change = actionChange(over, value);
        return problem ?? (change === null ? null : save(change.path, change.value));
      },
      rate: rateOf('answers', withActions),
    }),
    levels: useLevelsChange(client, levels, user, save),
  };
};

const askedAnswer = (client: Api, change: AskedChange, shown: SettingValues) =>
  askedRow(change, tableWords, {
    client,
    rows: (held) => actionRows(withAutonomy(shown, { actions: held ?? {} })),
  });

const isAnyBusy = ({ level, table, levels }: ReturnType<typeof useChanges>): boolean =>
  level.busy || table.busy || levels.busy;

const Form = ({ client, read, level, actions, levels }: FormProps): ReactNode => {
  const user = read.values.user;
  const change = useChanges({ client, read, level, actions, levels });
  const picked = typeof change.level.value === 'string' ? change.level.value : autonomyLevel({});
  const shown = withAutonomy(user, { level: picked, actions: change.table.value ?? {} });
  return (
    <>
      <LevelForm
        client={client}
        title={level.node.title}
        user={user}
        picked={picked}
        change={alone(change.level, change.table, change.levels)}
        disabled={change.table.busy || change.levels.busy}
      />
      <Stack gap="xs">
        <SettingName id="autonomy-actions" title={actions.node.title} settingKey="autonomy.actions" />
        <ActionsForm
          headedBy="autonomy-actions-title"
          keyName="autonomy.actions"
          node={actions.node}
          held={actions.value}
          table={{ rows: actionRows(shown), answers: (action, risk) => cellAnswers(shown, { action, risk }) }}
          asked={askedAnswer(client, change.table, shown)}
          notes={autonomyLevels(user).map((one) => actionRows(withAutonomy(shown, { level: one })))}
          of="user"
          disabled={isAnyBusy(change)}
          start={change.table.start}
        >
          <ChangeBar
            change={alone(change.table, change.level, change.levels)}
            name="autonomy.actions"
            words={tableWords}
            hint={text('ui.autonomy.cell.hint')}
          />
        </ActionsForm>
      </Stack>
      <OwnLevels
        client={client}
        user={user}
        field={levels}
        change={alone(change.levels, change.level, change.table)}
        disabled={isAnyBusy(change)}
      />
      <Overridden settingKey="autonomy" />
    </>
  );
};

/**
 * The autonomy group of the user config: the level, with what each decides alone and asks, what each action does at each risk, of the
 * level, and the user's own levels. A cell saves alone; a change that lets more happen without the user asks first.
 */
export const AutonomyBlock = ({ client, read }: { client: Api; read: SettingsRead }): ReactNode => {
  const fields = new Map(settingFields(read, 'user').map((field) => [field.path.join('.'), field]));
  const [level, actions, levels] = ['level', 'actions', 'levels'].map((name) => fields.get(`autonomy.${name}`));
  return level === undefined || actions === undefined || levels === undefined ? null : (
    <Form client={client} read={read} level={level} actions={actions} levels={levels} />
  );
};
