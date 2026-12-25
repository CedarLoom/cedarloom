import './setting-cells.css';
import { Button, Group, NativeSelect, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { type Cell, cellKey, type RowChange, type RowDraft, type RowShape } from './setting-cells.ts';
import { simpleDraft } from './setting-draft.ts';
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

const fieldOf = ({ path, node }: Cell) => ({ path, node, resolved: undefined });

/** A row's inputs; where its shape has several kinds, the kind is picked first and decides them. */
export const RowInputs = ({
  shape: { kinds },
  row,
  disabled,
  edit,
}: {
  shape: RowShape;
  row: RowDraft;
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
      <SimpleControl
        key={cellKey(cell)}
        field={fieldOf(cell)}
        draft={row.cells[cellKey(cell)] ?? simpleDraft(cell.node, undefined)}
        disabled={disabled}
        required={cell.required}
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
}): ReactNode => (
  <Stack gap="xs" className="setting-cells-row" role="group" aria-label={name} ref={focus ? focusFirst : undefined}>
    {heading}
    <RowInputs {...inputs} />
    <Group gap="xs">
      {moves}
      <RemoveRow label={removeLabel} disabled={inputs.disabled} onClick={remove} />
    </Group>
  </Stack>
);
