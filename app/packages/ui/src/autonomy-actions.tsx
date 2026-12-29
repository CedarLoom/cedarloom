import './autonomy.css';
import {
  ACTION_LISTS,
  actionChange,
  actionsChanged,
  type ActionRow,
  type ActionsOf,
  actionTable,
  type JsonValue,
  listNode,
  listOf,
  type SettingField,
  type SettingsRead,
  type SettingValues,
  withList,
} from '@cedarloom/core';
import { Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { ActionLines, type AskedRow, type RowLists } from './action-lines.tsx';
import { ActionListEditor } from './action-lists.tsx';
import type { Api } from './api.ts';
import {
  type AskedChange,
  AskedChangeQuestion,
  ChangeNote,
  type Kept,
  type Said,
  useAskedChange,
} from './asked-change.tsx';
import { AnswerCount } from './autonomy-replay.tsx';
import { text } from './message.ts';
import type { Rate } from './setting-change.tsx';
import { looserAnswers } from './setting-rank.ts';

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
  const { title, risk, answer, reach, isList } = change;
  if (reach !== null && !isList) {
    const upTo = text('ui.autonomy.reach', { reach: reach.upTo, tells: reach.tells });
    return saidText(said, { to: 'answer', level, action: title, answer: upTo });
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

/** What a change of the actions of `of` loosens, by the answers it leaves in effect there. */
export const actionsRate =
  (user: SettingValues, of: ActionsOf): Rate =>
  (from, to) =>
    looserAnswers(
      'answers',
      actionTable(user, of, from ?? undefined).rows,
      actionTable(user, of, to ?? undefined).rows,
    );

/** The question before looser answers, null for none: at the row of the one action it is about, or at the setting's for several. */
export const askedRow = (
  change: AskedChange,
  words: (said: Said) => string,
  {
    client,
    repo,
    rows,
  }: { client: Api; repo?: string | undefined; rows: (actions: JsonValue) => readonly ActionRow[] },
): AskedRow | null => {
  const { asked } = change;
  if (asked === null) return null;
  const { cells = [] } = asked.loosens;
  const [first] = cells;
  return {
    action: cells.every(({ action }) => action === first?.action) ? (first?.action ?? null) : null,
    ofList: cells.every(({ from, to }) => from === to),
    reaches: cells.some(({ from }) => from === 'ask'),
    rows: rows(asked.value),
    question: (staysOut) => (
      // Another pick while one is asked about is a question of its own, read out anew.
      <AskedChangeQuestion key={JSON.stringify(asked.value)} change={change} words={words} staysOut={staysOut}>
        <AnswerCount client={client} cells={cells} repo={repo} />
      </AskedChangeQuestion>
    ),
  };
};

/** What the last change of actions came to, for the row of its action. */
export const actionNote = (change: AskedChange, name: string, words: (said: Said) => string): FormProps['note'] => {
  const { before, value: after } = change.last ?? {};
  const isOne = change.saving.error === null && actionsChanged(before, after) === 1;
  return {
    action: isOne ? (actionChange(before, after)?.action ?? null) : null,
    line: <ChangeNote change={change} name={name} words={words} />,
  };
};

/** The change of the actions of a `watch` entry or of a cedarloom.json, and its question for the table and, while that is not `open`, for the row. */
export const usePlaceActions = (
  client: Api,
  { field, user, of, repo, open }: PlaceOf & { field: SettingField; user: SettingValues; open: boolean },
  kept: Omit<Kept, 'rate'>,
) => {
  const change = useAskedChange(client, field, { ...kept, rate: actionsRate(user, of) });
  const asked = askedRow(change, (said) => actionWords(false, said), {
    client,
    repo,
    rows: (actions) => actionTable(user, of, actions ?? undefined).rows,
  });
  return { change, asked, question: open && asked?.action !== null ? null : asked?.question(false) };
};

interface PlaceOf {
  of: ActionsOf;
  /** The repository whose decisions a question counts. */
  repo: string | undefined;
}

interface FormProps
  extends Pick<Parameters<typeof ActionLines>[0], 'table' | 'note' | 'disabled' | 'start' | 'cancel'> {
  /** The dotted key of the actions. */
  keyName: string;
  /** The schema of the actions. */
  node: SettingField['node'];
  /** The actions as the config holds them. */
  held: JsonValue | undefined;
  /** The change that is asked about at the row of its action; null for none. */
  asked: AskedRow | null;
  notes?: readonly (readonly ActionRow[])[];
  of: 'user' | ActionsOf['kind'];
}

const WITHOUT = { user: 'level', entry: 'inherited', project: 'inherited', level: 'default' } as const;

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

/** The actions with their lists: a pick, a way back or a saved list starts the change of the actions it makes. */
export const ActionsForm = ({ node, note, notes = [], of, ...lines }: FormProps): ReactNode => (
  <Stack gap="md">
    <Text size="sm">{text('ui.autonomy.answers.about', { of })}</Text>
    <ActionLines {...lines} note={note} notes={notes} lists={rowLists({ node, ...lines })} without={WITHOUT[of]} />
    {note.action === null && note.line}
  </Stack>
);

/** The actions of a `watch` entry or of a cedarloom.json, over what applies there without them; `field` holds them and `change` writes them whole. */
export const PlaceActions = ({
  read,
  field,
  of,
  keyName,
  change,
  asked,
}: {
  read: SettingsRead;
  field: SettingField;
  of: ActionsOf;
  keyName: string;
  change: AskedChange;
  asked: AskedRow | null;
}): ReactNode => (
  <ActionsForm
    keyName={keyName}
    node={field.node}
    held={field.value}
    table={actionTable(read.values.user, of, change.value)}
    asked={asked}
    note={actionNote(change, keyName, (said) => actionWords(false, said))}
    of={of.kind}
    disabled={change.busy}
    // Actions that set nothing go, so the place follows what applies without them.
    start={(actions, stays) => change.start(Object.keys(actions).length === 0 ? null : actions, stays)}
    cancel={change.cancel}
  />
);
