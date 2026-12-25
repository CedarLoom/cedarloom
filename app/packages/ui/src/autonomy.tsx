import './autonomy.css';
import {
  actionChange,
  actionRows,
  autonomyLevel,
  autonomyLevels,
  isBuiltInLevel,
  levelDisorder,
  type SettingField,
  settingFields,
  type SettingsRead,
  type SettingValues,
  withAutonomy,
  withCell,
  withoutCells,
} from '@cedarloom/core';
import { Anchor, Radio, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { type AskedChange, ChangeBar, type Said, useAskedChange } from './asked-change.tsx';
import { AutonomyReplay } from './autonomy-replay.tsx';
import { ActionsTable } from './autonomy-table.tsx';
import { APP_REPO_URL } from './github-page.ts';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { SettingName } from './setting-name.tsx';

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

const levelWords = ({ value, undo, isAsked }: Said): string =>
  text('ui.autonomy.level.said', {
    said: isAsked ? 'asked' : 'saved',
    undo: String(undo),
    level: levelText(typeof value === 'string' ? value : autonomyLevel({})),
  });

// A change of the table in words: the cell and its answer, or that the action follows its level again.
const actionWords = ({ before, value, undo, isAsked }: Said): string => {
  const change = actionChange(before, value);
  if (change === null) return '';
  const { title, risk, answer, followsLevel } = change;
  const what = risk === null ? 'row' : 'cell';
  return text('ui.autonomy.cell.said', {
    said: isAsked ? 'asked' : 'saved',
    undo: String(undo),
    action: title,
    to: `${what}${followsLevel ? 'Level' : ''}`,
    risk: text('ui.agents.risk', { risk: risk ?? '' }),
    answer: text('ui.autonomy.answer', { answer: answer ?? '' }),
  });
};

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
  const blocked = levelProblem(shown);
  const replayed = change.asked === null || blocked !== null ? null : autonomyLevel(shown);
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
            blocked={blocked}
            hint={text('ui.autonomy.level.hint')}
            isQuiet
          />
        </div>
      </Stack>
      <AutonomyReplay client={client} level={replayed} />
    </div>
  );
};

// A change without its Undo while the other one is asked about, so one question is open at a time.
const alone = (change: AskedChange, other: AskedChange): AskedChange =>
  other.busy ? { ...change, undo: null } : change;

interface FormProps {
  client: Api;
  read: SettingsRead;
  level: SettingField;
  actions: SettingField;
}

const Form = ({ client, read, level, actions }: FormProps): ReactNode => {
  const user = read.values.user;
  const levelChange = useAskedChange(client, level, (_over, value) => ({ path: level.path, value }));
  const table = useAskedChange(client, actions, actionChange);
  const picked = typeof levelChange.value === 'string' ? levelChange.value : autonomyLevel({});
  const shown = withAutonomy(user, { level: picked, actions: table.value ?? {} });
  return (
    <>
      <LevelForm
        client={client}
        title={level.node.title}
        user={user}
        shown={shown}
        change={alone(levelChange, table)}
        disabled={table.busy}
      />
      <Stack gap="xs">
        <SettingName id="autonomy-actions" title={actions.node.title} settingKey="autonomy.actions" />
        <Text size="sm">{text('ui.autonomy.answers.about')}</Text>
        <ActionsTable
          user={shown}
          rows={actionRows(shown)}
          notes={autonomyLevels(user).map((one) => actionRows(withAutonomy(shown, { level: one })))}
          disabled={levelChange.busy || table.busy}
          pick={(cell) => table.start(withCell(actions.value, cell))}
          reset={(action) => table.start(withoutCells(actions.value, action))}
        />
        <div className="autonomy-bar" data-sticky>
          <ChangeBar
            change={alone(table, levelChange)}
            name="autonomy.actions"
            words={actionWords}
            blocked={levelProblem(shown)}
            hint={text('ui.autonomy.cell.hint', { preview: String(levelChange.busy) })}
          />
        </div>
      </Stack>
      <Overridden settingKey="autonomy" />
    </>
  );
};

/**
 * The autonomy group of the user config: the level, with what each decides alone and asks, and what each action does at each risk, of
 * the picked level before it is saved. A cell saves alone; both ask first, as every setting of security and merging does.
 */
export const AutonomyBlock = ({ client, read }: { client: Api; read: SettingsRead }): ReactNode => {
  const fields = new Map(settingFields(read, 'user').map((field) => [field.path.join('.'), field]));
  const [level, actions] = [fields.get('autonomy.level'), fields.get('autonomy.actions')];
  return level === undefined || actions === undefined ? null : (
    <Form client={client} read={read} level={level} actions={actions} />
  );
};
