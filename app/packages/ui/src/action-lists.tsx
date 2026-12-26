import { type JsonValue, sameSaved, type SchemaNode } from '@cedarloom/core';
import { Button, Group, Stack, Text } from '@mantine/core';
import { type ReactNode, useId, useState } from 'react';
import { text } from './message.ts';
import { type RowChange, type TableDraft, tableDraftOf, tableValue } from './setting-cells.ts';
import { TableControl } from './setting-table-control.tsx';
import { namedBy, SettingName } from './setting-name.tsx';

const isBlank = (item: JsonValue): boolean => Object.keys(item ?? {}).length === 0;

// The items the rows hold, null while one of them holds nothing yet.
const itemsOf = (draft: TableDraft): JsonValue[] | null => {
  const value = draft.rows === undefined ? [] : tableValue(draft);
  return Array.isArray(value) && !value.some(isBlank) ? value : null;
};

interface ListProps {
  title: string;
  keyName: string;
  node: SchemaNode;
  held: JsonValue | undefined;
  disabled: boolean;
  save: (items: JsonValue[]) => void;
}

/** A list of an action as rows with Add, saved by its button; what is typed stays until the config holds it. */
export const ActionListEditor = ({ title, keyName, node, held, disabled, save }: ListProps): ReactNode => {
  const id = useId();
  const [typed, setTyped] = useState<TableDraft | null>(null);
  const draft = typed ?? tableDraftOf(node, held);
  if (draft === null) return null;
  const items = itemsOf(draft);
  const isHeld = items !== null && sameSaved(items, held ?? []);
  // Once the config holds what was typed, the rows follow it again, as with Undo.
  if (typed !== null && isHeld) setTyped(null);
  // As in any other table, a removed row is a change by itself, unless another row is not complete.
  const edit = (next: TableDraft, change?: RowChange): void => {
    const left = change === 'removed' ? itemsOf(next) : null;
    if (left === null || typed !== null) setTyped(next);
    if (left !== null && !sameSaved(left, held ?? [])) save(left);
  };
  return (
    <Stack gap="xs" role="group" aria-labelledby={`${id}-title`}>
      <SettingName id={id} title={title} settingKey={keyName} />
      <TableControl
        field={{ path: keyName.split('.'), node, resolved: undefined, headedBy: namedBy(id) }}
        draft={draft}
        disabled={disabled}
        onChange={edit}
      />
      {items === null && (
        <Text size="sm" c="dimmed">
          {text('ui.settings.unfinished')}
        </Text>
      )}
      {items !== null && !isHeld && (
        <Group>
          <Button size="xs" disabled={disabled} onClick={() => save(items)}>
            {text('ui.settings.save')}
          </Button>
        </Group>
      )}
    </Stack>
  );
};
