import { ACTION_GROUPS, type ActionAnswer, type ActionRow, type withAnswer } from '@cedarloom/core';
import { Button, NativeSelect, Text, VisuallyHidden } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { KeyLabel } from './setting-name.tsx';

type Picked = Parameters<typeof withAnswer>[1];

const riskText = (risk: string): string => text('ui.agents.risk', { risk });

/** What an action answers, in words: at its one risk, or up to a risk. */
export const answerText = ({ answer, upTo }: ActionAnswer): string =>
  text('ui.autonomy.answer', { answer, upTo: upTo ?? 'none' });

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

/** A change of answers that is asked about: the action it is about, null for several, and the rows it would leave. */
export interface AskedRow {
  action: ActionRow['action'] | null;
  /** Whether it changes a list of the action and no answer. */
  ofList: boolean;
  rows: readonly ActionRow[];
  question: ReactNode;
}

interface RowProps {
  /** The dotted key of the table's actions. */
  keyName: string;
  lists: RowLists;
  /** Whether what a row leaves out follows a level, else what applies without the table's actions. */
  ofLevel: boolean;
  row: ActionRow;
  asked: AskedRow | null;
  /** The row at each level that can be picked. */
  atLevels: readonly ActionRow[];
  disabled: boolean;
  pick: (picked: Picked) => void;
  reset: (action: ActionRow['action']) => void;
}

// The row as the change that is asked about would leave it.
const askedOf = ({ asked, row }: Pick<RowProps, 'asked' | 'row'>): ActionRow | undefined =>
  asked?.rows.find(({ action }) => action === row.action);

const OwnMark = ({ isOwn }: { isOwn: boolean }): ReactNode => (
  <span aria-hidden className="autonomy-own" data-shown={isOwn || undefined}>
    ●
  </span>
);

const ownText = (ofLevel: boolean, isOwn: boolean): string => (ofLevel ? String(isOwn) : (isOwn && 'here') || 'false');

// Each answer an action may take, the strictest first: at its one risk, or up to each risk it is read at.
const answersOf = ({ risks }: ActionRow): ActionAnswer[] => [
  { answer: 'ask', upTo: null },
  ...(['notify', 'allow'] as const).flatMap((answer): ActionAnswer[] =>
    risks.length === 1 ? [{ answer, upTo: null }] : risks.map((upTo) => ({ answer, upTo })),
  ),
];

const valueOf = ({ answer, upTo }: ActionAnswer): string => (upTo === null ? answer : `${answer} ${upTo}`);

// Whether an answer is looser than any that takes effect.
const isOver = ({ most, risks }: ActionRow, { answer, upTo }: ActionAnswer): boolean => {
  if (most === undefined || answer === 'ask') return false;
  if (most.answer === 'ask' || (most.answer === 'notify' && answer === 'allow')) return true;
  return upTo !== null && most.upTo !== null && risks.indexOf(upTo) > risks.indexOf(most.upTo);
};

const AnswerPick = ({
  row,
  asked,
  ofLevel,
  disabled,
  pick,
}: Pick<RowProps, 'row' | 'asked' | 'ofLevel' | 'disabled' | 'pick'>): ReactNode => {
  const { action, title, isOwn } = row;
  const answers = answersOf(row);
  const next = askedOf({ asked, row }) ?? row;
  return (
    <span className="autonomy-cell" data-asked={valueOf(next) !== valueOf(row) || undefined}>
      <NativeSelect
        size="xs"
        aria-label={text('ui.autonomy.answer.name', { action: title, own: ownText(ofLevel, isOwn) })}
        disabled={disabled}
        value={valueOf(row)}
        data={answers.map((one) => ({ value: valueOf(one), disabled: isOver(row, one), label: answerText(one) }))}
        onChange={(event) => {
          // Not every browser focuses a control that is clicked, and the focus comes back to where the question began.
          event.currentTarget.focus();
          const picked = answers.find((one) => valueOf(one) === event.currentTarget.value);
          if (picked !== undefined) pick({ action, ...picked });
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
  const [readAt, ...others] = row.risks;
  const narrowed = text('ui.autonomy.narrowed', { of: ofLevel ? 'user' : 'place' });
  return (
    <th scope="row">
      <Text component="span" size="sm" fw={500}>
        {row.title}
      </Text>
      <KeyLabel name={`${keyName}.${row.action}`} />
      {readAt !== undefined && others.length === 0 && (
        <Text component="span" size="xs" c="dimmed">
          {text('ui.autonomy.read-at', { risk: riskText(readAt) })}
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

// What the question of a row stands beside: the whole row, from inside a cell, as one of its own would take a column.
const AskedAt = ({ children }: { children: ReactNode }): ReactNode => <div className="autonomy-asked">{children}</div>;

const ListsButton = ({ title, open, toggle }: { title: string; open: boolean; toggle: () => void }): ReactNode => (
  <Button
    size="compact-xs"
    variant="default"
    aria-expanded={open}
    aria-label={text('ui.autonomy.lists', { action: title })}
    onClick={toggle}
  >
    {text('ui.autonomy.lists', { action: 'none' })}
  </Button>
);

const Row = ({ row, keyName, atLevels, lists, ofLevel, reset, ...picks }: RowProps): ReactNode => {
  const [open, setOpen] = useState(false);
  const { asked } = picks;
  const isAsked = asked !== null && asked.action === row.action;
  const atLists = isAsked && asked.ofList && open;
  return (
    <>
      <tr className="asked-at">
        <RowName row={row} keyName={keyName} ofLevel={ofLevel} atLevels={atLevels}>
          {lists.has(row.action) && <ListsButton title={row.title} open={open} toggle={() => setOpen((now) => !now)} />}
        </RowName>
        <td>
          <AnswerPick row={row} ofLevel={ofLevel} {...picks} />
        </td>
        <td className="autonomy-back" data-shown={row.isOwn || undefined}>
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
          {isAsked && !atLists && <AskedAt>{asked.question}</AskedAt>}
        </td>
      </tr>
      {open && (
        <tr className="autonomy-lists asked-at">
          <td colSpan={3}>
            {lists.show(row)}
            {atLists && <AskedAt>{asked.question}</AskedAt>}
          </td>
        </tr>
      )}
    </>
  );
};

/**
 * What each action does, one choice each: at the one risk it is always read at, or up to which risk. An answer is marked where the
 * table's own actions give it, with the way back to what applies without them, and the lists of an action open under its row. `notes`
 * holds the rows at each level that can be picked, so a pick changes no height.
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
          <th scope="col">{text('ui.autonomy.answer.column')}</th>
          <td>
            <VisuallyHidden>{backText(rest.ofLevel, 'none')}</VisuallyHidden>
          </td>
        </tr>
      </thead>
      {ACTION_GROUPS.map((group) => (
        <tbody key={group}>
          <tr>
            <th scope="rowgroup" colSpan={3} className="autonomy-group">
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
