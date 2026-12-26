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
import { type AskedChange, ChangeBar, type Said, useAskedChange } from './asked-change.tsx';
import { ActionsForm, actionWords, saidText } from './autonomy-actions.tsx';
import { text } from './message.ts';
import { RemoveRow } from './setting-cells-control.tsx';
import { AddKey } from './setting-map-control.tsx';
import { SettingName } from './setting-name.tsx';
import { isObject, valueAt } from './setting-rows.ts';

const levelsIn = (value: JsonValue | undefined): Record<string, JsonValue> => (isObject(value) ? value : {});

const levelNames = (levels: Record<string, JsonValue>): string[] =>
  Object.keys(levels).filter((name) => !isComment(name));

/** The change of the user's own levels, each written alone with `save`. */
export const useLevelsChange = (
  client: Api,
  field: SettingField,
  save: (path: string[], value: JsonValue) => Promise<string | null>,
): AskedChange =>
  useAskedChange(client, field, {
    heldIn: ({ user }) => valueAt(user, field.path),
    write: async (over, value) => {
      const change = levelChange(over, value);
      return change === null ? null : save([...field.path, change.name], change.after ?? null);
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

// One own level: its name, the button that opens its table and the one that removes it.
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
  children: (headedBy: string) => ReactNode;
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
      {open && children(id)}
    </Stack>
  );
};

// The table of the level `name` as `shown`; a change is one of all the levels `held`.
const LevelTable = ({
  user,
  field,
  name,
  held,
  shown,
  headedBy,
  disabled,
  start,
}: {
  user: SettingValues;
  field: SettingField;
  name: string;
  held: Record<string, JsonValue>;
  shown: JsonValue | undefined;
  headedBy: string;
  disabled: boolean;
  start: (levels: JsonValue) => void;
}): ReactNode => {
  const { additionalProperties: node } = field.node;
  if (typeof node !== 'object') return null;
  return (
    <ActionsForm
      headedBy={headedBy}
      keyName={`autonomy.levels.${name}`}
      node={node}
      held={held[name]}
      table={actionTable(user, { kind: 'level', name }, shown)}
      of="level"
      disabled={disabled}
      start={(actions) => start({ ...held, [name]: actions })}
    />
  );
};

const without = (levels: Record<string, JsonValue>, name: string): Record<string, JsonValue> => {
  const { [name]: _gone, ...others } = levels;
  return others;
};

/** The user's own levels: a name with Add, then each level with the table of its actions. */
export const OwnLevels = ({
  user,
  field,
  change,
  disabled,
}: {
  user: SettingValues;
  field: SettingField;
  change: AskedChange;
  disabled: boolean;
}): ReactNode => {
  const [open, setOpen] = useState<string | null>(null);
  const held = levelsIn(field.value);
  // A level that is asked about stays until it is removed, so its button takes the focus back.
  const shown = { ...held, ...levelsIn(change.value) };
  return (
    <Stack gap="xs">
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
          {(headedBy) => (
            <LevelTable {...{ user, field, name, held, headedBy, disabled }} shown={shown[name]} start={change.start} />
          )}
        </OwnLevel>
      ))}
      <div className="autonomy-bar" data-sticky>
        <ChangeBar change={change} name="autonomy.levels" words={levelWords} hint={text('ui.autonomy.own.hint')} />
      </div>
    </Stack>
  );
};
