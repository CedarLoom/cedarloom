import { Button, Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { isFirstMatch, type RowChange, rowDraftOf, type TableDraft, type TableRow } from './setting-cells.ts';
import { Row, type RowsProps } from './setting-cells-control.tsx';
import { FieldHeading } from './setting-simple-control.tsx';
import { SoftButton } from './soft-button.tsx';

// Move up and Move down of the row at `at`, saved with what else is typed, so that no order in between takes effect.
const Moves = ({
  name: key,
  at,
  total,
  disabled,
  move,
}: {
  name: string;
  at: number;
  total: number;
  disabled: boolean;
  move: (to: number) => void;
}): ReactNode => (
  <>
    <SoftButton
      off={disabled || at === 0}
      name={text('ui.settings.row-up', { n: at + 1, key })}
      label={text('ui.agents.move-up')}
      onClick={() => move(at - 1)}
    />
    <SoftButton
      off={disabled || at === total - 1}
      name={text('ui.settings.row-down', { n: at + 1, key })}
      label={text('ui.agents.move-down')}
      onClick={() => move(at + 1)}
    />
  </>
);

/** A list with several fields per item: Add, then a row per item with an input per field. A new row comes last, so it moves nothing. */
export const TableControl = ({ field, draft, disabled, onChange }: RowsProps<TableDraft>): ReactNode => {
  // Whether the last row was just added, which takes the focus.
  const [added, setAdded] = useState(false);
  const key = field.path.join('.');
  const { shape, rows = [] } = draft;
  const edit = (next: TableRow[], change?: RowChange) => onChange({ ...draft, rows: next }, change);
  const add = () => {
    setAdded(true);
    edit([...rows, { ...rowDraftOf(shape), id: Math.max(-1, ...rows.map(({ id }) => id)) + 1 }]);
  };
  const remove = (at: number) => {
    setAdded(false);
    edit(rows.toSpliced(at, 1), 'removed');
  };
  const move = (row: TableRow, to: number) => {
    setAdded(false);
    edit(rows.filter((one) => one !== row).toSpliced(to, 0, row));
  };
  return (
    <Stack gap="xs">
      <FieldHeading keyName={key} description={field.node.description} headed={field.headedBy !== undefined} />
      {isFirstMatch(field.node) && <Text size="sm">{text('ui.settings.first-match')}</Text>}
      <Button
        size="xs"
        variant="default"
        w="fit-content"
        aria-label={text('ui.settings.row-add', { key })}
        disabled={disabled}
        onClick={add}
      >
        {text('ui.settings.list-add')}
      </Button>
      {rows.map((row, at) => (
        <Row
          key={row.id}
          name={text('ui.settings.row', { n: at + 1, key })}
          removeLabel={text('ui.settings.row-remove', { n: at + 1, key })}
          shape={shape}
          row={row}
          focus={added && at === rows.length - 1}
          disabled={disabled}
          edit={(next) => edit(rows.with(at, { ...next, id: row.id }))}
          moves={<Moves name={key} at={at} total={rows.length} disabled={disabled} move={(to) => move(row, to)} />}
          remove={() => remove(at)}
        />
      ))}
    </Stack>
  );
};
