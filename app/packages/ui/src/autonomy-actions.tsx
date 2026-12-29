import './autonomy.css';
import {
  ACTION_LISTS,
  actionChange,
  actionsChanged,
  type ActionRow,
  type ActionsOf,
  type ActionTable,
  actionTable,
  type JsonValue,
  listNode,
  listOf,
  type SettingField,
  type SettingsRead,
  withCell,
  withList,
  withMergeChoice,
  withoutCells,
} from '@cedarloom/core';
import { Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ActionListEditor } from './action-lists.tsx';
import { type AskedChange, ChangeBar, type Said } from './asked-change.tsx';
import { ActionsTable, type RowLists } from './autonomy-table.tsx';
import { text } from './message.ts';

const NOTHING = { level: 'none', action: '', risk: '', answer: '', count: 0 };

/** A change of autonomy in words, asked about, saved or taken back. */
export const saidText = ({ undo, isAsked }: Said, change: Partial<typeof NOTHING> & { to: string }): string =>
  text('ui.autonomy.said', { said: isAsked ? 'asked' : 'saved', undo: String(undo), ...NOTHING, ...change });

// What a change does, as `ui.autonomy.said` names it.
const whatChanges = (
  ofLevel: boolean,
  { risk, isList, isLifted, followsLevel }: NonNullable<ReturnType<typeof actionChange>>,
): string => {
  if (isList) return isLifted ? 'lifted' : 'list';
  const under = ofLevel ? 'Level' : 'Under';
  return `${risk === null ? 'row' : 'cell'}${followsLevel ? under : ''}`;
};

/** A change of actions, of the own level `level` where one is named: the action or its cell with the answer, a list, or that the action follows again what applies without them. */
export const actionWords = (ofLevel: boolean, said: Said, level = 'none'): string => {
  const count = actionsChanged(said.before, said.value);
  if (count > 1) return saidText(said, { to: 'several', level, count });
  const change = actionChange(said.before, said.value);
  if (change === null) return '';
  const { title, risk, answer, merges } = change;
  if (merges !== null) {
    const choice = text('ui.autonomy.merges', { choice: merges });
    return saidText(said, { to: 'answer', level, action: title, answer: choice });
  }
  if (risk === null && answer !== null) {
    return saidText(said, { to: 'answer', level, action: title, answer: text('ui.autonomy.answer', { answer }) });
  }
  return saidText(said, {
    to: whatChanges(ofLevel, change),
    level,
    action: title,
    risk: text('ui.agents.risk', { risk: risk ?? '' }),
    answer: text('ui.autonomy.answer', { answer: answer ?? '' }),
  });
};

interface FormProps {
  /** The ids of the heading that names the table. */
  headedBy: string;
  /** The dotted key of the actions. */
  keyName: string;
  /** The schema of the actions. */
  node: SettingField['node'];
  /** The actions as the config holds them, which `table` shows with the change that is asked about. */
  held: JsonValue | undefined;
  table: ActionTable;
  notes?: readonly (readonly ActionRow[])[];
  of: 'user' | ActionsOf['kind'];
  disabled: boolean;
  start: (actions: Record<string, JsonValue>) => void;
  /** The place that asks about a change. */
  children?: ReactNode;
}

// The lists of each action the schema gives them to, each saved with `start`.
const rowLists = ({
  keyName,
  node,
  held,
  disabled,
  start,
}: Pick<FormProps, 'keyName' | 'node' | 'held' | 'disabled' | 'start'>): RowLists => ({
  has: (action) => ACTION_LISTS.some((list) => listNode(node, action, list) !== undefined),
  show: ({ action, title }) => (
    <Stack gap="md">
      {ACTION_LISTS.map((list) => {
        const schema = listNode(node, action, list);
        return schema === undefined ? null : (
          <ActionListEditor
            key={list}
            title={text('ui.autonomy.list', { list, action: title })}
            keyName={`${keyName}.${action}.${list}`}
            node={schema}
            held={listOf(held, action, list)}
            disabled={disabled}
            save={(items) => start(withList(held, { action, list, items }))}
          />
        );
      })}
    </Stack>
  ),
});

/** The table of actions with its lists: a pick, a reset or a saved list starts the change of the actions it makes. */
export const ActionsForm = ({
  headedBy,
  keyName,
  node,
  held,
  table,
  notes = [],
  of,
  disabled,
  start,
  children,
}: FormProps): ReactNode => (
  <Stack gap="xs">
    <Text size="sm">{text('ui.autonomy.answers.about', { of })}</Text>
    <ActionsTable
      headedBy={headedBy}
      keyName={keyName}
      rows={table.rows}
      answers={table.answers}
      mergesUpTo={table.mergesUpTo}
      notes={notes}
      lists={rowLists({ keyName, node, held, disabled, start })}
      ofLevel={of === 'user'}
      disabled={disabled}
      pick={(cell) => start(withCell(held, cell))}
      pickMerges={(choice) => start(withMergeChoice(held, choice))}
      reset={(action) => start(withoutCells(held, action))}
    />
    {children}
  </Stack>
);

/** The actions of an owners or repos entry or of a cedarloom.json, over what applies there without them; `field` holds them and `change` writes them whole. */
export const PlaceActions = ({
  read,
  field,
  of,
  keyName,
  headedBy,
  change,
}: {
  read: SettingsRead;
  field: SettingField;
  of: ActionsOf;
  keyName: string;
  headedBy: string;
  change: AskedChange;
}): ReactNode => (
  <ActionsForm
    headedBy={headedBy}
    keyName={keyName}
    node={field.node}
    held={field.value}
    table={actionTable(read.values.user, of, change.value)}
    of={of.kind}
    disabled={change.busy}
    // Actions that set nothing go, so the place follows what applies without them.
    start={(actions) => change.start(Object.keys(actions).length === 0 ? null : actions)}
  >
    <div className="autonomy-bar" data-sticky>
      <ChangeBar
        change={change}
        name={keyName}
        words={(said) => actionWords(false, said)}
        hint={text('ui.autonomy.cell.hint', { preview: 'false' })}
      />
    </div>
  </ActionsForm>
);
