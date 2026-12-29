import './autonomy.css';
import {
  ACTION_GROUPS,
  type ActionRow,
  type ActionTable,
  type JsonValue,
  reachOf,
  stopsOf,
  tellingOf,
  withAnswer,
  withoutCells,
  withReach,
  withTelling,
} from '@cedarloom/core';
import { Button, Stack, Switch, Text } from '@mantine/core';
import { type ReactNode, useId, useState } from 'react';
import { BackLink } from './back-link.tsx';
import { FoldSection } from './fold-section.tsx';
import { text } from './message.ts';
import { SettingLine, SettingParts } from './setting-line.tsx';
import { namedBy, SettingName } from './setting-name.tsx';
import { OriginText } from './setting-origin.tsx';
import { type Stop, StopButtons, StopSlider } from './stop-slider.tsx';

type Action = ActionRow['action'];
type Answer = ActionRow['cells'][number]['answer'];

const ANSWERS: readonly Answer[] = ['ask', 'notify', 'allow'];
const TELLING = ['all', 'some', 'none'] as const;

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

const reachText = (action: Action, reach: string, tells: (typeof TELLING)[number]): string =>
  text('ui.autonomy.reach.about', { reach, tells, stops: stopsOf(action).length < 5 ? 'few' : 'all' });

const answerText = (answer: Answer, risk: string): string =>
  text('ui.autonomy.answer.about', { answer, risk: text('ui.agents.risk', { risk }) });

// The answer of an action read at one risk.
const answerOf = ({ cells: [cell] }: ActionRow): Answer => cell?.answer ?? 'ask';

// What a row does as it is, and every text a pick could show there.
const saysOf = (row: ActionRow): { shown: string; all: string[] } => {
  const { action, readAt } = row;
  if (readAt !== null)
    return { shown: answerText(answerOf(row), readAt), all: ANSWERS.map((answer) => answerText(answer, readAt)) };
  return {
    shown: reachText(action, reachOf(row), tellingOf(row)),
    all: stopsOf(action).flatMap((reach) => TELLING.map((tells) => reachText(action, reach, tells))),
  };
};

/** A line that keeps the room of the longest of the texts it may show. */
export const SteadyLine = ({ id, shown, all }: { id?: string; shown: string; all: readonly string[] }): ReactNode => (
  <span className="autonomy-steady" id={id}>
    {[...new Set([shown, ...all])].map((one) => (
      <span key={one} data-shown={one === shown || undefined}>
        {one}
      </span>
    ))}
  </span>
);

/** The lists of an action, which More opens: whether it takes any, and their editor. */
export interface RowLists {
  has: (action: Action) => boolean;
  show: (row: ActionRow) => ReactNode;
}

/** A change of answers that is asked about: the action it is about, null for several, and the rows it would leave. */
export interface AskedRow {
  action: Action | null;
  /** Whether it changes a list of the action and no answer. */
  ofList: boolean;
  /** Whether it lets anything happen that asks now, and not only lists or telling. */
  reaches: boolean;
  rows: readonly ActionRow[];
  /** `staysOut` leaves the focus on the control, where the arrow keys pick the next value. */
  question: (staysOut: boolean) => ReactNode;
}

interface LinesProps {
  /** The dotted key of the actions. */
  keyName: string;
  /** The actions as the config holds them. */
  held: JsonValue | undefined;
  table: ActionTable;
  lists: RowLists;
  asked: AskedRow | null;
  /** What the last change came to, and the action it was about, null for none and for several. */
  note: { action: Action | null; line: ReactNode };
  /** The rows at each level that can be picked. */
  notes: readonly (readonly ActionRow[])[];
  /** Whether what a row leaves out follows a level, a mix of what applies elsewhere, or asks. */
  without: 'level' | 'inherited' | 'default';
  disabled: boolean;
  /** `stays`: the control stays, so the focus does too. */
  start: (actions: Record<string, JsonValue>, stays?: boolean) => void;
  cancel: () => void;
}

interface LineProps extends Omit<LinesProps, 'note' | 'notes'> {
  row: ActionRow;
  /** The row at each level that can be picked. */
  atLevels: readonly ActionRow[];
  note: ReactNode;
}

// Why `action` cannot take what `actions` sets, null where it can.
const refusedText = ({ refused }: ActionTable, action: Action, actions: JsonValue): string | null => {
  const found = refused(action, actions);
  return found && text('ui.autonomy.refused', { by: found.of === null ? 'file' : 'place', of: found.of ?? '' });
};

// The stops of an action: up to which risk it needs no question, or its one answer.
const stopsIn = ({ row, held, table }: Pick<LineProps, 'row' | 'held' | 'table'>) => {
  const { action, readAt } = row;
  const at = readAt === null ? reachOf(row) : answerOf(row);
  const stopOf = (value: string, label: string, actions: Record<string, JsonValue>) => ({
    actions,
    stop: { value, label, refused: value === at ? null : refusedText(table, action, actions) } satisfies Stop,
  });
  return readAt === null
    ? stopsOf(action).map((reach) =>
        stopOf(reach, text('ui.autonomy.stop', { stop: reach }), withReach(held, row, reach)),
      )
    : ANSWERS.map((answer) => stopOf(answer, text('ui.autonomy.answer', { answer }), withAnswer(held, action, answer)));
};

// The value of a row, as its control names it.
const valueOf = (row: ActionRow): string => (row.readAt === null ? reachOf(row) : answerOf(row));

// The control of an action: a slider over the risks, or its one answer.
const Control = ({
  id,
  isAsked,
  onPick,
  ...line
}: Pick<LineProps, 'row' | 'held' | 'table' | 'asked' | 'disabled' | 'start' | 'cancel'> & {
  id: string;
  isAsked: boolean;
  onPick: () => void;
}): ReactNode => {
  const { row, asked, disabled, start, cancel } = line;
  const found = stopsIn(line);
  const next = isAsked ? asked?.rows.find(({ action }) => action === row.action) : undefined;
  const Stops = row.readAt === null ? StopSlider : StopButtons;
  return (
    <Stops
      headedBy={namedBy(id)}
      describedBy={`${id}-says`}
      stops={found.map(({ stop }) => stop)}
      value={valueOf(row)}
      asked={next === undefined ? null : valueOf(next)}
      disabled={disabled}
      pick={(value) => {
        if (value === valueOf(row)) {
          if (isAsked) cancel();
          return;
        }
        const picked = found.find(({ stop }) => stop.value === value);
        if (picked === undefined) return;
        onPick();
        start(picked.actions, true);
      }}
    />
  );
};

// Whether the user is told of what the action does up to its risk.
const Telling = ({ row, held, disabled, start }: Pick<LineProps, 'row' | 'held' | 'disabled' | 'start'>): ReactNode => {
  const isNever = reachOf(row) === 'none';
  return (
    <Switch
      label={text('ui.autonomy.tells')}
      description={text('ui.autonomy.tells.about', { reach: isNever ? 'none' : 'some' })}
      checked={tellingOf(row) !== 'none'}
      disabled={disabled || isNever}
      onChange={(event) => {
        event.currentTarget.focus();
        start(withTelling(held, row, event.currentTarget.checked), true);
      }}
    />
  );
};

// What an action does as it is set, what its lists and the projects narrow, and the button that opens the rest of it.
const About = ({
  id,
  row,
  atLevels,
  without,
  more,
}: Pick<LineProps, 'row' | 'atLevels' | 'without'> & {
  id: string;
  more: { open: boolean; toggle: () => void } | null;
}): ReactNode => {
  const narrowed = text('ui.autonomy.narrowed', { of: without === 'level' ? 'user' : 'place' });
  return (
    <>
      <SteadyLine id={`${id}-says`} {...saysOf(row)} />
      <SteadyLine shown={scopeText(row)} all={atLevels.map(scopeText)} />
      {row.narrowable && <SteadyLine shown={row.narrowed ? narrowed : ''} all={[narrowed]} />}
      {more !== null && (
        <Button
          size="compact-xs"
          variant="default"
          mt={4}
          aria-expanded={more.open}
          aria-label={text('ui.autonomy.more', { open: String(more.open), action: row.title })}
          onClick={more.toggle}
        >
          {text('ui.autonomy.more', { open: String(more.open), action: 'none' })}
        </Button>
      )}
    </>
  );
};

// Whether the question belongs to what More opens: a list, or whether the action tells.
const isOfMore = ({ readAt }: ActionRow, { ofList, reaches }: AskedRow): boolean =>
  ofList || (readAt === null && !reaches);

const isSet = ({ cells }: ActionRow): boolean => cells.some(({ isOwn }) => isOwn);

// Whether an action has more to set: whether it tells, or its lists.
const hasMore = (row: ActionRow, lists: RowLists): boolean => row.readAt === null || lists.has(row.action);

// What More opens: whether the action tells, its lists, and the question about one of them.
const More = ({
  row,
  held,
  lists,
  disabled,
  start,
  question,
}: Pick<LineProps, 'row' | 'held' | 'lists' | 'disabled' | 'start'> & { question: ReactNode }): ReactNode => (
  <Stack gap="md" className="asked-at" pt="xs">
    {row.readAt === null && <Telling row={row} held={held} disabled={disabled} start={start} />}
    {lists.has(row.action) && lists.show(row)}
    {question}
  </Stack>
);

// Where the answers of a row come from, and the way back to what applies without them.
const wayBack = ({
  row,
  keyName,
  held,
  without,
  disabled,
  start,
}: Omit<LineProps, 'atLevels' | 'note'>): Pick<Parameters<typeof SettingParts>[0], 'state' | 'back'> => ({
  state: <OriginText from={isSet(row) ? 'here' : without} />,
  back: isSet(row) && (
    <BackLink
      name={`${keyName}.${row.action}`}
      back={{ origin: without === 'default' ? 'default' : 'level', value: undefined }}
      disabled={disabled}
      onClick={() => start(withoutCells(held, row.action))}
    />
  ),
});

// The question of a row, beside the row or, for what More opened, there; null where the change is about another one.
const questionOf = ({ row, asked }: Pick<LineProps, 'row' | 'asked'>, open: boolean, byStop: boolean) => {
  if (asked === null || asked.action !== row.action) return null;
  return { inMore: open && isOfMore(row, asked), shown: asked.question(byStop) };
};

const ActionLine = ({ atLevels, note, ...line }: LineProps): ReactNode => {
  const { row, keyName, lists, without, disabled } = line;
  const [open, setOpen] = useState(false);
  // Whether the last change came from the stops, whose question leaves the focus there.
  const [byStop, setByStop] = useState(false);
  const id = useId();
  const key = `${keyName}.${row.action}`;
  const question = questionOf(line, open, byStop);
  const startOther: LineProps['start'] = (actions, stays) => {
    setByStop(false);
    line.start(actions, stays);
  };
  const more = { open, toggle: () => setOpen((now) => !now) };
  return (
    <SettingLine label={key}>
      <SettingParts
        name={<SettingName id={id} title={row.title} settingKey={key} />}
        about={<About {...{ id, row, atLevels, without }} more={hasMore(row, lists) ? more : null} />}
        {...wayBack({ ...line, start: startOther })}
        question={question?.inMore === false && question.shown}
      >
        <Control
          {...line}
          id={id}
          isAsked={question !== null}
          disabled={disabled && !(question !== null && byStop)}
          onPick={() => setByStop(true)}
        />
      </SettingParts>
      {open && <More {...line} start={startOther} question={question?.inMore === true && question.shown} />}
      {note}
    </SettingLine>
  );
};

/**
 * What each action does without a question, in one row each: a slider over the risks, or Ask, Tell or Do for one that always counts as the
 * same risk, with where that comes from, the way back and, under More, its lists and whether it tells. What no built-in level reaches is folded.
 * `notes` holds the rows at each level that can be picked, so a pick changes no height.
 */
export const ActionLines = ({ note, notes, ...rest }: LinesProps): ReactNode => {
  const id = useId();
  const { rows } = rest.table;
  return ACTION_GROUPS.map((group) => {
    const own = rows.filter((row) => row.group === group);
    const title = (
      <Text component="span" fw={600} size="sm" id={`${id}-${group}`}>
        {text('ui.autonomy.group', { group })}
      </Text>
    );
    const lines = (
      <div className="action-lines">
        {own.map((row) => (
          <ActionLine
            key={row.action}
            row={row}
            atLevels={notes.flatMap((at) => at.filter(({ action }) => action === row.action))}
            note={note.action === row.action && note.line}
            {...rest}
          />
        ))}
      </div>
    );
    if (group !== 'optIn')
      return (
        <div key={group} role="group" aria-labelledby={`${id}-${group}`}>
          {title}
          {lines}
        </div>
      );
    const set = own.filter(isSet).length;
    return (
      <FoldSection
        key={group}
        id={`${id}-${group}`}
        title={title}
        note={text('ui.settings.section-count', { set, total: own.length })}
        startOpen={false}
        // An Undo may ask about a row that is folded away.
        forceOpen={own.some(({ action }) => action === rest.asked?.action)}
      >
        {lines}
      </FoldSection>
    );
  });
};
