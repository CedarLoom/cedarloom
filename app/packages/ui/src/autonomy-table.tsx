import {
  ACTION_GROUPS,
  type ActionRow,
  type ActionTable,
  MERGE_CHOICES,
  type MergeChoice,
  mergeChoice,
  type withCell,
} from '@cedarloom/core';
import { Button, NativeSelect, Text, VisuallyHidden } from '@mantine/core';
import { type ReactNode, useState } from 'react';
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

/** The lists of an action, which a table opens under its row: whether it takes any, and their editor. */
export interface RowLists {
  has: (action: ActionRow['action']) => boolean;
  show: (row: ActionRow) => ReactNode;
}

interface RowProps {
  /** The dotted key of the table's actions. */
  keyName: string;
  answers: ActionTable['answers'];
  mergesUpTo?: ActionTable['mergesUpTo'];
  lists: RowLists;
  /** Whether what a row leaves out follows a level, else what applies without the table's actions. */
  ofLevel: boolean;
  row: ActionRow;
  /** The row at each level that can be picked. */
  atLevels: readonly ActionRow[];
  disabled: boolean;
  pick: (cell: PickedCell) => void;
  pickMerges: (choice: MergeChoice) => void;
  reset: (action: ActionRow['action']) => void;
}

const OwnMark = ({ isOwn }: { isOwn: boolean }): ReactNode => (
  <span aria-hidden className="autonomy-own" data-shown={isOwn || undefined}>
    ●
  </span>
);

const ownText = (ofLevel: boolean, isOwn: boolean): string => (ofLevel ? String(isOwn) : (isOwn && 'here') || 'false');

// What merges by itself, one choice over every risk.
const MergePick = ({
  row: { title, cells },
  ofLevel,
  mergesUpTo = 'full',
  disabled,
  pickMerges,
}: Pick<RowProps, 'row' | 'ofLevel' | 'mergesUpTo' | 'disabled' | 'pickMerges'>): ReactNode => {
  const isOwn = cells.some((cell) => cell.isOwn);
  return (
    <span className="autonomy-cell">
      <NativeSelect
        size="xs"
        aria-label={text('ui.autonomy.answer.name', { action: title, own: ownText(ofLevel, isOwn) })}
        disabled={disabled}
        value={mergeChoice(cells)}
        data={MERGE_CHOICES.map((choice, at) => ({
          value: choice,
          disabled: at > MERGE_CHOICES.indexOf(mergesUpTo),
          label: text('ui.autonomy.merges', { choice }),
        }))}
        onChange={(event) => {
          event.currentTarget.focus();
          const picked = MERGE_CHOICES.find((choice) => choice === event.currentTarget.value);
          if (picked !== undefined) pickMerges(picked);
        }}
      />
      <OwnMark isOwn={isOwn} />
    </span>
  );
};

const AnswerPick = ({
  answers: answersOf,
  ofLevel,
  row: { action, title, readAt },
  cell,
  disabled,
  pick,
}: Pick<RowProps, 'answers' | 'ofLevel' | 'row' | 'disabled' | 'pick'> & { cell: Cell }): ReactNode => {
  const { risk, answer: held, isOwn } = cell;
  const own = ownText(ofLevel, isOwn);
  // The held answer is always one to show, also while its change is only asked about.
  const answers = answersOf(action, risk).map(({ answer, first }) => ({
    answer,
    first: answer === held ? null : first,
  }));
  return (
    <span className="autonomy-cell">
      <NativeSelect
        size="xs"
        aria-label={
          readAt === null
            ? text('ui.autonomy.cell', { action: title, risk: riskText(risk), own })
            : text('ui.autonomy.answer.name', { action: title, own })
        }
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
      <OwnMark isOwn={isOwn} />
    </span>
  );
};

// An action's name, the risk it always counts as, and what its lists and the projects narrow, with the button that opens the lists.
const RowName = ({
  row,
  keyName,
  ofLevel,
  atLevels,
  children,
}: Pick<RowProps, 'row' | 'keyName' | 'ofLevel' | 'atLevels'> & { children: ReactNode }): ReactNode => {
  const narrowed = text('ui.autonomy.narrowed', { of: ofLevel ? 'user' : 'place' });
  return (
    <th scope="row">
      <Text component="span" size="sm" fw={500}>
        {row.title}
      </Text>
      <KeyLabel name={`${keyName}.${row.action}`} />
      {row.readAt !== null && (
        <Text component="span" size="xs" c="dimmed">
          {text('ui.autonomy.read-at', { risk: riskText(row.readAt) })}
        </Text>
      )}
      <SteadyLine shown={scopeText(row)} all={atLevels.map(scopeText)} />
      {row.narrowable && <SteadyLine shown={row.narrowed ? narrowed : ''} all={[narrowed]} />}
      {children}
    </th>
  );
};

const backText = (ofLevel: boolean, action: string): string =>
  text(ofLevel ? 'ui.autonomy.back' : 'ui.autonomy.reset', { action });

// What an action answers: a choice per risk, and one over all of them for merges and an action read at one risk.
const RowPicks = ({
  row,
  mergesUpTo,
  pickMerges,
  ...pick
}: Omit<RowProps, 'keyName' | 'atLevels' | 'lists' | 'reset'>): ReactNode => {
  if (row.action === 'merge') {
    return (
      <td colSpan={4}>
        <MergePick
          row={row}
          ofLevel={pick.ofLevel}
          mergesUpTo={mergesUpTo}
          disabled={pick.disabled}
          pickMerges={pickMerges}
        />
      </td>
    );
  }
  const place = (risk: string) => (row.readAt === null ? { 'data-label': riskText(risk) } : { colSpan: 4 });
  return row.cells.map((cell) => (
    <td key={cell.risk} {...place(cell.risk)}>
      <AnswerPick row={row} cell={cell} {...pick} />
    </td>
  ));
};

const Row = ({ row, keyName, atLevels, lists, ofLevel, reset, ...picks }: RowProps): ReactNode => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr>
        <RowName row={row} keyName={keyName} ofLevel={ofLevel} atLevels={atLevels}>
          {lists.has(row.action) && (
            <Button
              size="compact-xs"
              variant="default"
              aria-expanded={open}
              aria-label={text('ui.autonomy.lists', { action: row.title })}
              onClick={() => setOpen((now) => !now)}
            >
              {text('ui.autonomy.lists', { action: 'none' })}
            </Button>
          )}
        </RowName>
        <RowPicks row={row} ofLevel={ofLevel} {...picks} />
        <td className="autonomy-back" data-shown={row.cells.some(({ isOwn }) => isOwn) || undefined}>
          <Button
            size="compact-xs"
            variant="default"
            disabled={picks.disabled}
            aria-label={backText(ofLevel, row.title)}
            onClick={(event) => {
              event.currentTarget.focus();
              reset(row.action);
            }}
          >
            {backText(ofLevel, 'none')}
          </Button>
        </td>
      </tr>
      {open && (
        <tr className="autonomy-lists">
          <td colSpan={6}>{lists.show(row)}</td>
        </tr>
      )}
    </>
  );
};

/**
 * What each action does at each risk, or at the one it is always read at, and for merges one choice of what merges by itself: a choice per cell, marked where the table's own actions give its answer, the way back to what
 * applies without them, and the lists of an action. `notes` holds the rows at each level that can be picked, so a pick changes no height.
 */
export const ActionsTable = ({
  headedBy,
  rows,
  notes,
  ...rest
}: Omit<RowProps, 'row' | 'atLevels'> & {
  /** The ids of the heading that names the table. */
  headedBy: string;
  rows: readonly ActionRow[];
  notes: readonly (readonly ActionRow[])[];
}): ReactNode => (
  <div className="autonomy-table-box">
    <table className="autonomy-table" aria-labelledby={headedBy}>
      <thead>
        <tr>
          <th scope="col">{text('ui.autonomy.action')}</th>
          {(rows[0]?.cells ?? []).map(({ risk }) => (
            <th key={risk} scope="col">
              {riskText(risk)}
            </th>
          ))}
          <td>
            <VisuallyHidden>{backText(rest.ofLevel, 'none')}</VisuallyHidden>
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
