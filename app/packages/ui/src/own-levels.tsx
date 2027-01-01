import {
  actionTable,
  isComment,
  isLevelName,
  type JsonValue,
  levelChange,
  type SettingField,
  type SettingValues,
} from '@cedarloom/core';
import { Button, Group, Stack, Text } from '@mantine/core';
import { type ReactNode, useId, useState } from 'react';
import type { Api } from './api.ts';
import type { AskedRow } from './action-lines.tsx';
import { type AskedChange, ChangeBar, type Said, useAskedChange } from './asked-change.tsx';
import { actionsRate, ActionsForm, actionWords, askedRow, saidText } from './autonomy-actions.tsx';
import { text } from './message.ts';
import { RemoveRow } from './setting-cells-control.tsx';
import { AddKey } from './setting-map-control.tsx';
import { SettingName } from './setting-name.tsx';
import { valueAt } from './setting-rows.ts';
import { isObject } from '@cedarloom/core';

const levelsIn = (value: JsonValue | undefined): Record<string, JsonValue> => (isObject<JsonValue>(value) ? value : {});

const levelNames = (levels: Record<string, JsonValue>): string[] =>
  Object.keys(levels).filter((name) => !isComment(name));

/** The change of the user's own levels, each written alone with `save`. */
export const useLevelsChange = (
  client: Api,
  field: SettingField,
  user: SettingValues,
  save: (path: string[], value: JsonValue) => Promise<string | null>,
): AskedChange =>
  useAskedChange(client, field, {
    heldIn: (values) => valueAt(values.user, field.path),
    write: async (over, value) => {
      const change = levelChange(over, value);
      return change === null ? null : save([...field.path, change.name], change.after ?? null);
    },
    // A level that comes or goes changes no answer: nothing takes it yet, and one that is taken cannot go.
    rate: (from, to) => {
      const { name, before, after } = levelChange(from, to) ?? {};
      return name === undefined || before === undefined || after === undefined
        ? null
        : actionsRate(user, { kind: 'level', name })(before, after);
    },
  });

const levelWords = (said: Said): string => {
  const change = levelChange(said.before, said.value);
  if (change === null) return '';
  const { name, before, after } = change;
  if (before !== undefined && after !== undefined) return actionWords(false, { ...said, before, value: after }, name);
  return saidText(said, { to: after === undefined ? 'removed' : 'added', level: name });
};

// Why `name` cannot be the one of a new level beside those `held`; null where it can.
const refusalOf = (held: Record<string, JsonValue>, name: string): string | null => {
  const isTaken = Object.hasOwn(held, name);
  return isTaken || !isLevelName(name) ? text('ui.autonomy.own.refused', { name, taken: String(isTaken) }) : null;
};

// One own level: its name, the button that opens its actions and the one that removes it.
const OwnLevel = ({
  name,
  open,
  disabled,
  toggle,
  remove,
  children,
}: {
  name: string;
  open: boolean;
  disabled: boolean;
  toggle: () => void;
  remove: () => void;
  children: ReactNode;
}): ReactNode => {
  const id = useId();
  return (
    <Stack gap="xs" role="group" aria-labelledby={id}>
      <Group gap="xs">
        <Text id={id} size="sm" fw={500}>
          {name}
        </Text>
        <Button
          size="xs"
          variant="default"
          aria-expanded={open}
          aria-label={text('ui.project.change', { name })}
          onClick={toggle}
        >
          {text('ui.project.change', { name: 'none' })}
        </Button>
        <RemoveRow
          label={text('ui.settings.map-remove', { key: 'autonomy.levels', entry: name })}
          disabled={disabled}
          onClick={remove}
        />
      </Group>
      {open && children}
    </Stack>
  );
};

const NO_NOTE = { action: null, line: null };

// The actions of the level `name`; a change is one of all the levels `held`.
const LevelActions = ({
  user,
  field,
  name,
  held,
  asked,
  disabled,
  start,
  cancel,
}: {
  user: SettingValues;
  field: SettingField;
  name: string;
  held: Record<string, JsonValue>;
  asked: AskedRow | null;
  disabled: boolean;
  start: AskedChange['start'];
  cancel: () => void;
}): ReactNode => {
  const { additionalProperties: node } = field.node;
  if (typeof node !== 'object') return null;
  return (
    <ActionsForm
      keyName={`autonomy.levels.${name}`}
      node={node}
      held={held[name]}
      table={actionTable(user, { kind: 'level', name }, held[name])}
      asked={asked}
      // The levels say themselves what their last change came to, which stays as one is closed.
      note={NO_NOTE}
      of="level"
      disabled={disabled}
      start={(actions, stays) => start({ ...held, [name]: actions }, stays)}
      cancel={cancel}
    />
  );
};

const without = (levels: Record<string, JsonValue>, name: string): Record<string, JsonValue> => {
  const { [name]: _gone, ...others } = levels;
  return others;
};

// The question before a change of a level, for its actions where those are `open`, else below the levels.
const askedLevel = (
  { client, user, field, change }: Pick<LevelsProps, 'client' | 'user' | 'field' | 'change'>,
  open: string | null,
): { inRows: AskedRow | null; below: ReactNode } => {
  const name = change.asked === null ? undefined : levelChange(field.value, change.asked.value)?.name;
  const asked = askedRow(change, levelWords, {
    client,
    rows: (levels) =>
      name === undefined ? [] : actionTable(user, { kind: 'level', name }, levelsIn(levels)[name]).rows,
  });
  return asked !== null && open === name && asked.action !== null
    ? { inRows: asked, below: null }
    : { inRows: null, below: asked?.question(false) };
};

interface LevelsProps {
  client: Api;
  user: SettingValues;
  field: SettingField;
  change: AskedChange;
  disabled: boolean;
}

/** The user's own levels: a name with Add, then each level with the rows of its actions. */
export const OwnLevels = ({ client, user, field, change, disabled }: LevelsProps): ReactNode => {
  const [open, setOpen] = useState<string | null>(null);
  const held = levelsIn(field.value);
  const shown = levelsIn(change.value);
  const asked = askedLevel({ client, user, field, change }, open);
  return (
    <Stack gap="xs" className="asked-at">
      <SettingName id="autonomy-levels" title={field.node.title} settingKey="autonomy.levels" />
      <Text size="sm">{text('ui.autonomy.own.about')}</Text>
      <AddKey
        label={text('ui.autonomy.own.name')}
        refusal={(name) => refusalOf(held, name)}
        disabled={disabled}
        add={(name) => {
          setOpen(name);
          change.start({ ...held, [name]: {} });
        }}
      />
      {levelNames(shown).map((name) => (
        <OwnLevel
          key={name}
          name={name}
          open={open === name}
          disabled={disabled}
          toggle={() => setOpen((now) => (now === name ? null : name))}
          remove={() => change.start(without(held, name))}
        >
          <LevelActions
            {...{ user, field, name, held, disabled }}
            asked={asked.inRows}
            start={change.start}
            cancel={change.cancel}
          />
        </OwnLevel>
      ))}
      <ChangeBar change={change} name="autonomy.levels" words={levelWords} hint={text('ui.autonomy.own.hint')} />
      {asked.below}
    </Stack>
  );
};
