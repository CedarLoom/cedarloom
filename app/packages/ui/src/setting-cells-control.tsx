import './setting-cells.css';
import { Button, Group, NativeSelect, Stack, Text } from '@mantine/core';
import { type ReactNode, useId } from 'react';
import { text } from './message.ts';
import { type Cell, cellKey, type RowChange, type RowDraft, type RowShape } from './setting-cells.ts';
import { type SimpleDraft, simpleDraft } from './setting-draft.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { type Entered, SimpleControl } from './setting-simple-control.tsx';

/** What the control of a setting of several inputs takes, its draft of the form `D`. */
export interface RowsProps<D> {
  field: Entered;
  draft: D;
  disabled: boolean;
  onChange: (next: D, change?: RowChange) => void;
}

/** Moves the focus to the first input of a row as it appears. */
export const focusFirst = (row: HTMLElement | null): void => {
  row?.querySelector<HTMLElement>('input, select')?.focus();
};

/** The button that takes a row out, named by it. */
export const RemoveRow = ({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}): ReactNode => (
  <Button size="xs" variant="default" aria-label={label} disabled={disabled} onClick={onClick}>
    {text('ui.settings.remove')}
  </Button>
);

// One input of a row; a setting of its own, which the schema titles, is headed as every setting is, and one that is the whole row
// is named by the row `of`.
const CellInput = ({
  cell: { path, node, required },
  of,
  ...control
}: {
  cell: Cell;
  of: RowName | undefined;
  draft: SimpleDraft;
  disabled: boolean;
  onChange: (next: SimpleDraft) => void;
}): ReactNode => {
  const id = useId();
  const field = { path, node, resolved: undefined };
  if (path.length === 0 && of !== undefined)
    return <SimpleControl field={{ ...field, path: [of.name], headedBy: of.id }} required={required} {...control} />;
  if (node.title === undefined) return <SimpleControl field={field} required={required} {...control} />;
  return (
    <Stack gap={4}>
      <SettingName id={id} title={node.title} settingKey={path.join('.')}>
        {required && (
          <Text span c="var(--cl-danger-text)" aria-hidden>
            *
          </Text>
        )}
      </SettingName>
      <SimpleControl field={{ ...field, headedBy: namedBy(id) }} required={required} {...control} />
    </Stack>
  );
};

/** A row's name and the id of the element it names, which takes the focus. */
interface RowName {
  name: string;
  id: string;
}

/** A row's inputs; where its shape has several kinds, the kind is picked first and decides them. */
export const RowInputs = ({
  shape: { kinds },
  row,
  of,
  disabled,
  edit,
}: {
  shape: RowShape;
  row: RowDraft;
  of?: RowName;
  disabled: boolean;
  edit: (next: RowDraft) => void;
}): ReactNode => (
  <div className="setting-cells">
    {kinds.size > 1 && (
      <NativeSelect
        label={text('ui.settings.row-kind')}
        required
        disabled={disabled}
        data={['', ...kinds.keys()].map((kind) => ({
          value: kind,
          label: kind === '' ? text('ui.settings.none') : text('ui.settings.row-kinds', { kind }),
        }))}
        value={row.kind}
        onChange={(event) => edit({ ...row, kind: event.currentTarget.value })}
      />
    )}
    {(kinds.get(row.kind) ?? []).map((cell) => (
      <CellInput
        key={cellKey(cell)}
        cell={cell}
        of={of}
        draft={row.cells[cellKey(cell)] ?? simpleDraft(cell.node, undefined)}
        disabled={disabled}
        onChange={(next) => edit({ ...row, cells: { ...row.cells, [cellKey(cell)]: next } })}
      />
    ))}
  </div>
);

/** A row of several inputs under `name`, with Remove and before it `moves`, the buttons that move it; with `focus` its first input takes the focus as it appears. */
export const Row = ({
  name,
  heading,
  removeLabel,
  focus,
  moves,
  remove,
  ...inputs
}: Parameters<typeof RowInputs>[0] & {
  name: string;
  heading?: ReactNode;
  removeLabel: string;
  focus: boolean;
  moves?: ReactNode;
  remove: () => void;
}): ReactNode => {
  const id = useId();
  return (
    <Stack
      gap="xs"
      className="setting-cells-row"
      role="group"
      aria-label={name}
      id={id}
      tabIndex={-1}
      ref={focus ? focusFirst : undefined}
    >
      {heading}
      <RowInputs of={{ name, id }} {...inputs} />
      <Group gap="xs">
        {moves}
        <RemoveRow label={removeLabel} disabled={inputs.disabled} onClick={remove} />
      </Group>
    </Stack>
  );
};
