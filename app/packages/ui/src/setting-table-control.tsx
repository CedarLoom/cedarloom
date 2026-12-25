import { Button, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { type RowChange, rowDraftOf, type RowDraft, type TableDraft } from './setting-cells.ts';
import { Row, type RowsProps } from './setting-cells-control.tsx';
import { FieldHeading } from './setting-simple-control.tsx';

/** A list with several fields per item: Add, then a row per item with an input per field. A new row comes last, so it moves nothing. */
export const TableControl = ({ field, draft, disabled, onChange }: RowsProps<TableDraft>): ReactNode => {
  // Whether the last row was just added, which takes the focus.
  const [added, setAdded] = useState(false);
  const key = field.path.join('.');
  const { shape, rows = [] } = draft;
  const edit = (next: RowDraft[], change?: RowChange) => onChange({ ...draft, rows: next }, change);
  const add = () => {
    setAdded(true);
    edit([...rows, rowDraftOf(shape)]);
  };
  const remove = (at: number) => {
    setAdded(false);
    edit(rows.toSpliced(at, 1), 'removed');
  };
  return (
    <Stack gap="xs">
      <FieldHeading keyName={key} description={field.node.description} />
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
          key={at}
          name={text('ui.settings.row', { n: at + 1, key })}
          removeLabel={text('ui.settings.row-remove', { n: at + 1, key })}
          shape={shape}
          row={row}
          focus={added && at === rows.length - 1}
          disabled={disabled}
          edit={(next) => edit(rows.with(at, next))}
          remove={() => remove(at)}
        />
      ))}
    </Stack>
  );
};
