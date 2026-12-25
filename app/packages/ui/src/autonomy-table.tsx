import { ACTION_GROUPS, type ActionRow, cellAnswers, type SettingValues, type withCell } from '@cedarloom/core';
import { Button, NativeSelect, Text, VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import { KeyLabel } from './setting-name.tsx';

type Cell = ActionRow['cells'][number];
type PickedCell = Parameters<typeof withCell>[1];

const riskText = (risk: string): string => text('ui.agents.risk', { risk });
const answerText = (answer: string): string => text('ui.autonomy.answer', { answer });

// An answer that would leave a higher risk looser than a lower one, with what to change first.
const firstText = (answer: string, { risk, of }: { risk: string; of: string | null }): string =>
  text('ui.autonomy.first', {
    answer: answerText(answer),
    risk: riskText(risk),
    at: of === null ? 'all' : 'entry',
    of: of ?? '',
  });

// The things of a list of an action, each by its fields.
const listed = (list: readonly Record<string, string>[]): string =>
  list
    .map((one) =>
      Object.entries(one)
        .map(([field, glob]) => `${field} ${glob}`)
        .join(' + '),
    )
    .join(', ');

const scopeText = ({ scope: { allow, block } }: ActionRow): string => {
  const only = allow.map(listed).join('; ');
  return text('ui.autonomy.scope', {
    only: allow.length === 0 ? 'all' : 'some',
    allow: only === '' ? text('ui.project.nothing') : only,
    never: block.length === 0 ? 'none' : 'some',
    block: listed(block),
  });
};

// A line that keeps the room of the longest of the texts it may show.
const SteadyLine = ({ shown, all }: { shown: string; all: readonly string[] }): ReactNode => (
  <span className="autonomy-steady">
    {[...new Set([shown, ...all])].map((one) => (
      <Text key={one} component="span" size="xs" c="dimmed" data-shown={one === shown || undefined}>
        {one}
      </Text>
    ))}
  </span>
);

interface RowProps {
  user: SettingValues;
  row: ActionRow;
  /** The row at each level that can be picked. */
  atLevels: readonly ActionRow[];
  disabled: boolean;
  pick: (cell: PickedCell) => void;
  reset: (action: ActionRow['action']) => void;
}

const AnswerPick = ({
  user,
  row: { action, title },
  cell,
  disabled,
  pick,
}: Omit<RowProps, 'atLevels' | 'reset'> & { cell: Cell }): ReactNode => {
  const { risk, answer: held, isOwn } = cell;
  // The held answer is always one to show, also while its change is only asked about.
  const answers = cellAnswers(user, { action, risk }).map(({ answer, first }) => ({
    answer,
    first: answer === held ? null : first,
  }));
  return (
    <span className="autonomy-cell">
      <NativeSelect
        size="xs"
        aria-label={text('ui.autonomy.cell', { action: title, risk: riskText(risk), own: String(isOwn) })}
        disabled={disabled}
        value={held}
        data={answers.map(({ answer, first }) => ({
          value: answer,
          disabled: first !== null,
          label: first === null ? answerText(answer) : firstText(answer, first),
        }))}
        onChange={(event) => {
          // Not every browser focuses a control that is clicked, and the focus comes back to where the question began.
          event.currentTarget.focus();
          const picked = answers.find(({ answer }) => answer === event.currentTarget.value);
          if (picked?.first === null) pick({ action, risk, answer: picked.answer });
        }}
      />
      <span aria-hidden className="autonomy-own" data-shown={isOwn || undefined}>
        ●
      </span>
    </span>
  );
};

// An action's name, the risk it always counts as, and what its lists and the projects narrow.
const RowName = ({ row, atLevels }: Pick<RowProps, 'row' | 'atLevels'>): ReactNode => {
  const narrowed = text('ui.autonomy.narrowed');
  return (
    <th scope="row">
      <Text component="span" size="sm" fw={500}>
        {row.title}
      </Text>
      <KeyLabel name={`autonomy.actions.${row.action}`} />
      {row.readAt !== null && (
        <Text component="span" size="xs" c="dimmed">
          {text('ui.autonomy.read-at', { risk: riskText(row.readAt) })}
        </Text>
      )}
      <SteadyLine shown={scopeText(row)} all={atLevels.map(scopeText)} />
      {row.narrowable && <SteadyLine shown={row.narrowed ? narrowed : ''} all={[narrowed]} />}
    </th>
  );
};

const Row = ({ row, atLevels, reset, ...rest }: RowProps): ReactNode => (
  <tr>
    <RowName row={row} atLevels={atLevels} />
    {row.cells.map((cell) => (
      <td
        key={cell.risk}
        data-label={riskText(cell.risk)}
        data-unread={(row.readAt ?? cell.risk) !== cell.risk || undefined}
      >
        <AnswerPick row={row} cell={cell} {...rest} />
      </td>
    ))}
    <td className="autonomy-back" data-shown={row.cells.some(({ isOwn }) => isOwn) || undefined}>
      <Button
        size="compact-xs"
        variant="default"
        disabled={rest.disabled}
        aria-label={text('ui.autonomy.back', { action: row.title })}
        onClick={(event) => {
          event.currentTarget.focus();
          reset(row.action);
        }}
      >
        {text('ui.autonomy.back', { action: 'none' })}
      </Button>
    </td>
  </tr>
);

/**
 * What each action does at each risk: a choice per cell, marked where the user config's own actions give its answer, and the way back to
 * the level's answers. `notes` holds the rows at each level that can be picked, so a pick changes no height.
 */
export const ActionsTable = ({
  rows,
  notes,
  ...rest
}: Omit<RowProps, 'row' | 'atLevels'> & {
  rows: readonly ActionRow[];
  notes: readonly (readonly ActionRow[])[];
}): ReactNode => (
  <div className="autonomy-table-box">
    <table className="autonomy-table" aria-labelledby="autonomy-actions-title">
      <thead>
        <tr>
          <th scope="col">{text('ui.autonomy.action')}</th>
          {(rows[0]?.cells ?? []).map(({ risk }) => (
            <th key={risk} scope="col">
              {riskText(risk)}
            </th>
          ))}
          <td>
            <VisuallyHidden>{text('ui.autonomy.back', { action: 'none' })}</VisuallyHidden>
          </td>
        </tr>
      </thead>
      {ACTION_GROUPS.map((group) => (
        <tbody key={group}>
          <tr>
            <th scope="rowgroup" colSpan={6} className="autonomy-group">
              {text('ui.autonomy.group', { group })}
            </th>
          </tr>
          {rows
            .filter((row) => row.group === group)
            .map((row) => (
              <Row
                key={row.action}
                row={row}
                atLevels={notes.flatMap((at) => at.filter(({ action }) => action === row.action))}
                {...rest}
              />
            ))}
        </tbody>
      ))}
    </table>
  </div>
);
