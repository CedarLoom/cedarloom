import {
  isSecretSetting,
  type JsonValue,
  type SettingField,
  type SettingScope,
  type SettingsRead,
  settingFields,
  settingSection,
  sameSaved,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Switch, Text, Title } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Fragment, type ReactNode, use, useId, useState } from 'react';
import type { Api } from './api.ts';
import { LevelCount } from './autonomy-replay.tsx';
import { BackLink, guardRulesText } from './back-link.tsx';
import { useHostRule } from './branch-rules.tsx';
import { CloneContext, cloneQuery } from './config-clone.ts';
import { StatusBadge } from './badge.tsx';
import { FoldSection } from './fold-section.tsx';
import { HostSection, UserWins } from './host-settings.tsx';
import { isLevel } from './level-slider.tsx';
import { Failed } from './load.tsx';
import { text } from './message.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { SettingSearch } from './setting-search.tsx';
import { offOrOf, startOfValue, valueField } from './off-or-value.ts';
import { Overridden } from './overridden.tsx';
import { type FieldDraft, type OffOrDraft, SettingControl } from './setting-control.tsx';
import { fieldsDraftOf, fieldsValue, type RowChange, tableDraftOf, tableValue } from './setting-cells.ts';
import {
  filterSettingFields,
  searchRank,
  settingActions,
  settingSections,
  simpleDraft,
  simpleValue,
} from './setting-draft.ts';
import { holdsEntries, mapDraftOf, mapDraftValue, mapOf, settingWrites } from './setting-map.ts';
import { riskDraftOf, riskValue } from './setting-risk.ts';
import { gateOf, stepPath } from './review-cells.ts';
import { namedStep } from './review-text.ts';
import { appliesWithout, onTriggersPage, valueAt } from './setting-rows.ts';
import { OriginText, TurnedOff } from './setting-origin.tsx';
import { isLooser } from './setting-rank.ts';
import type { Ending } from './setting-simple-control.tsx';
import { tokenDraftOf, tokenDraftValue, tokenOf } from './token-source.ts';
import { useIsLast } from './said.tsx';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import {
  Ask,
  type Save,
  whileHeld,
  saveSetting,
  inOrder,
  ChangedUnder,
  Outcome,
  useSettingChange,
  useFocusBack,
} from './setting-change.tsx';

// The state of a setting that is off or a value, null for any other.
const offOrDraft = (field: SettingField): OffOrDraft | null => {
  const form = offOrOf(field.node);
  if (form === null) return null;
  const { on, value } = startOfValue(field, form);
  return { kind: 'offOr', form, on, inner: initialDraft({ ...valueField(field, form), value }), by: null };
};

// The state of a token or key, null for any other setting and for a source its fields cannot hold.
const sourceDraft = ({ node, value }: SettingField): FieldDraft | null => {
  const forms = tokenOf(node);
  const source = tokenDraftOf(value);
  return forms === null || source === null ? null : { kind: 'token', forms, source, touched: false };
};

/** A setting's control state from the value its scope holds. */
export const initialDraft = (field: SettingField): FieldDraft => {
  const map = mapOf(field.node);
  if (map !== null) return { kind: 'map', map, entries: mapDraftOf(map, field.value) };
  return (
    offOrDraft(field) ??
    sourceDraft(field) ??
    tableDraftOf(field.node, field.value) ??
    riskDraftOf(field.node, field.value ?? field.resolved ?? field.node.default) ??
    fieldsDraftOf(field.node, field.value) ??
    simpleDraft(field.node, field.value)
  );
};

/** Whether a setting is the actions of autonomy of a config or a `watch` entry, which a table of their own edits. */
export const isActions = ({ path }: Pick<SettingField, 'path'>): boolean =>
  path.at(-2) === 'autonomy' && path.at(-1) === 'actions';

/** The command that sets the setting `key` in `scope`, for a value whose form has no control. */
export const setCommand = (scope: SettingScope, key: string): string =>
  `cedarloom config set --scope ${scope} ${key} '<value as JSON>'`;

// Whether the last row of a table went that takes no empty list.
const isEmptied = ({ node }: SettingField, draft: FieldDraft): boolean =>
  draft.kind === 'table' && draft.rows?.length === 0 && (node.minItems ?? 0) > 0;

// The value of a setting that is off or a value: none while it is on without one, as with an emptied list that takes no empty one.
const offOrValue = (field: SettingField, { form, on, inner, by }: OffOrDraft): JsonValue | undefined => {
  if (by === null) return field.value;
  if (!on) return form.off;
  const value = currentDraftValue(valueField(field, form), inner);
  return Array.isArray(value) && value.length < (form.value.minItems ?? 0) ? undefined : value;
};

/** The value a setting's control holds, undefined while it holds none of its kind. */
export const currentDraftValue = (field: SettingField, draft: FieldDraft): JsonValue | undefined => {
  if (draft.kind === 'map') return mapDraftValue(draft.map, draft.entries);
  if (draft.kind === 'table') return isEmptied(field, draft) ? undefined : tableValue(draft);
  if (draft.kind === 'risk') return riskValue(draft);
  if (draft.kind === 'fields') return fieldsValue(draft);
  if (draft.kind === 'offOr') return offOrValue(field, draft);
  if (draft.kind === 'token') return draft.touched ? tokenDraftValue(draft.forms, draft.source) : field.value;
  return simpleValue(field.node, draft);
};

/** What a change of a setting affects, as badges. */
export const Effects = ({ effects }: { effects: SettingField['effects'] }): ReactNode =>
  effects.map((effect) => (
    <StatusBadge key={effect} kind="feature" status={effect}>
      {text('ui.settings.effect', { effect })}
    </StatusBadge>
  ));

// What applies without the scope's value: the resolved value where another setting decides it, else the default.
const defaultOf = ({ value, node, resolved }: SettingField): JsonValue | undefined =>
  value === undefined ? (resolved ?? node.default) : node.default;

// The setting as its control shows it: with the value in force, also where the scope holds none.
const shownOf = (field: SettingField): SettingField => {
  const { kind } = initialDraft(field);
  if (field.value !== undefined || field.hidden || kind === 'map' || kind === 'table' || kind === 'none') return field;
  return { ...field, value: defaultOf(field) };
};

// Where the value comes from, whether it has an effect, and what sets it over that.
const State = ({ read, field, scope }: Pick<SettingProps, 'read' | 'field' | 'scope'>): ReactNode => {
  const key = field.path.join('.');
  const inherited = Object.hasOwn(read.resolved, key) ? 'level' : 'default';
  return (
    <>
      <OriginText
        from={field.value === undefined && !field.hidden ? inherited : 'here'}
        looser={isLooser(
          field.path,
          appliesWithout(read, field),
          field.value,
          valueAt(read.values.user, ['autonomy', 'levels']),
        )}
      />
      <TurnedOff settingKey={key} read={read} />
      {scope === 'user' ? <Overridden settingKey={key} /> : <UserWins read={read} field={field} />}
    </>
  );
};

// How a kind of control saves: as it changes, as its field is left, or by its Save button.
const SAVES = {
  boolean: 'now',
  enum: 'now',
  list: 'now',
  string: 'left',
  integer: 'left',
  number: 'left',
  risk: 'now',
  map: 'button',
  table: 'button',
  fields: 'button',
  token: 'button',
  none: 'button',
} as const satisfies Record<Exclude<FieldDraft['kind'], 'offOr'>, 'now' | 'left' | 'button'>;

// How the setting's control saves: a secret list by its Save button, as the page never gets the items it would add one to; off or a
// value as its switch is flipped, else as the control of the value does, but a list by Save, as its items take effect together.
const savesAs = (field: SettingField, draft: FieldDraft): 'now' | 'left' | 'button' => {
  if (isLevel(field)) return 'now';
  if (draft.kind === 'offOr' && draft.by === 'switch') return 'now';
  if (draft.kind === 'offOr') return draft.inner.kind === 'list' ? 'button' : savesAs(field, draft.inner);
  return draft.kind === 'list' && isSecretSetting(field.path[0] ?? '') ? 'button' : SAVES[draft.kind];
};

// The draft of what is typed: the value's, for a setting that is off or a value.
const typedIn = (draft: FieldDraft): FieldDraft => (draft.kind === 'offOr' ? draft.inner : draft);

// Whether a switch is on whose value is still to be entered, so there is nothing to save yet.
const isOpened = (field: SettingField, draft: FieldDraft): boolean =>
  draft.kind === 'offOr' && currentDraftValue(field, draft) === undefined;

// Whether the setting is off or a value, and off.
const isOff = (field: SettingField): boolean => {
  const held = initialDraft(field);
  return held.kind === 'offOr' && !held.on;
};

// What a pick of a switch, a choice or a list sends: null where picking no value takes the held one out, undefined for no change.
const pickedValue = (field: SettingField, next: FieldDraft): JsonValue | undefined => {
  const picked = currentDraftValue(field, next);
  const { showSave, showRemove } = settingActions(field, picked);
  if (picked === undefined) return showRemove ? null : undefined;
  return showSave ? picked : undefined;
};

// What rows send once one was added or removed: null where that takes the setting out, undefined while another row is not complete.
const rowsValue = (field: SettingField, next: FieldDraft): JsonValue | undefined =>
  isEmptied(field, next) ? null : currentDraftValue(field, next);

// Whether rows are as the scope holds them, none where it holds no value.
const areHeld = ({ value: held }: SettingField, rows: JsonValue): boolean =>
  held === undefined ? Object.keys(rows ?? {}).length === 0 : JSON.stringify(rows) === JSON.stringify(held);

// Whether what is typed changes nothing: it is blank where that is no value or nothing is held, or what the scope holds.
const isNoChange = (field: SettingField, draft: FieldDraft, value: JsonValue | undefined): boolean => {
  if (value !== undefined && (value !== '' || field.value !== undefined)) return !settingActions(field, value).showSave;
  const typed = typedIn(draft);
  return 'text' in typed && (typed.text ?? '').trim() === '';
};

// What is typed and not saved, over the value the scope held as the typing began; `tried`: it was sent or cannot be, so
// leaving the field again does not send it.
interface Typed {
  draft: FieldDraft;
  over: JsonValue | undefined;
  tried: boolean;
}

// How a setting's control saves what is picked or typed in it through `start`.
const useEditing = (
  field: SettingField,
  {
    draft,
    value,
    keepFocus,
  }: { draft: FieldDraft; value: JsonValue | undefined } & { keepFocus: ReturnType<typeof useFocusBack> },
  [typed, setTyped]: [Typed | null, (next: Typed | null) => void],
  start: (value: JsonValue, byButton?: boolean) => void,
) => {
  const keep = (next: FieldDraft): void =>
    setTyped({ draft: next, tried: false, over: typed === null ? field.value : typed.over });
  // Sends rows of which one was added or removed; what else is typed in them stays until that is made.
  const sendRows = (next: FieldDraft, change: RowChange): void => {
    const rows = rowsValue(field, next);
    const held = rows !== undefined && areHeld(field, rows);
    if (held) setTyped(null);
    else if (typed !== null || rows === undefined) keep(next);
    if (held || rows === undefined) return;
    keepFocus(document.activeElement);
    start(rows, change === 'removed');
  };
  const onChange = (next: FieldDraft, change?: RowChange): void => {
    if (change !== undefined) {
      sendRows(next, change);
      return;
    }
    if (isOpened(field, next) || savesAs(field, next) !== 'now') {
      keep(next);
      return;
    }
    setTyped(null);
    const picked = pickedValue(field, next);
    if (picked === undefined) return;
    keepFocus(document.activeElement);
    start(picked);
  };
  const leave: Ending['leave'] = (from, entered) => {
    if (typed === null || (typed.tried && !entered)) return;
    if (isNoChange(field, draft, value)) {
      // A switch turned on stays so while its value is still to be entered.
      if (!isOff(field)) setTyped(null);
      return;
    }
    setTyped({ ...typed, tried: true });
    if (value === undefined) return;
    // A field left for elsewhere stays left, but for a question, which gives the focus back.
    if (entered) keepFocus(from);
    start(value);
  };
  return { onChange, leave };
};

// Whether the scope's value changed under what is typed, to another than it: not by the control's own save.
const changedUnder = (field: SettingField, typed: Typed | null, value: JsonValue | undefined): boolean =>
  typed !== null && !field.hidden && !sameSaved(typed.over, field.value) && !sameSaved(value, field.value);

/** The setting as a change that is sent leaves it, so its control shows that change meanwhile. */
export const changedBy = (
  shown: SettingField,
  { saving }: Pick<ReturnType<typeof useSettingChange>, 'saving'>,
): SettingField => {
  const pending = saving.sending ? saving.variables : undefined;
  return pending === undefined ? shown : { ...shown, value: pending.value ?? undefined };
};

// What is typed and not saved: whether it was left as no value of its kind, is rows of which one is not complete, or waits for Save.
const typedState = (field: SettingField, typed: Typed | null, value: JsonValue | undefined) => {
  if (typed === null) return { invalid: false, unfinished: false, waits: false };
  const { kind } = typedIn(typed.draft);
  const rows = kind === 'map' || kind === 'table';
  return {
    invalid: typed.tried && value === undefined,
    unfinished: rows && value === undefined,
    waits: savesAs(field, typed.draft) === 'button' && !isNoChange(field, typed.draft, value),
  };
};

/**
 * A setting's control that saves by itself, and the change it makes: a switch, a choice and a list save at once, a text or
 * number as its field is left, rows, a token's source or a secret list by its Save button, and a row that is removed or only a key at once.
 * `shown` is the setting with the value the control starts from. What was typed stays after a refusal; a switch or choice shows
 * what the scope holds.
 */
export const useSettingEdit = (
  field: Parameters<typeof useSettingChange>[0] & SettingField,
  shown: SettingField,
  save: Save,
  made: () => void = () => undefined,
) => {
  const [typed, setTyped] = useState<Typed | null>(null);
  const drop = (): void => setTyped(null);
  const change = useSettingChange(field, save, () => {
    drop();
    made();
  });
  const { saving, asked } = change;
  const draft = typed?.draft ?? initialDraft(changedBy(shown, change));
  const value = currentDraftValue(field, draft);
  const busy = saving.sending || asked !== null;
  const keepFocus = useFocusBack(busy);
  const { onChange, leave } = useEditing(field, { draft, value, keepFocus }, [typed, setTyped], change.start);
  // A button that starts a change gets the focus back after a question that is cancelled.
  const start = (next: JsonValue, goes = false): void => {
    keepFocus(document.activeElement);
    change.start(next, goes);
  };
  const { waits, ...problems } = typedState(field, typed, value);
  return {
    ...change,
    start,
    cancel: () => {
      if (savesAs(field, draft) !== 'button') drop();
      change.cancel();
    },
    drop,
    control: {
      field: shown,
      draft,
      levels: field.levels,
      asked: asked?.to,
      disabled: busy,
      onChange,
      ending: { leave, drop },
      ...problems,
      under: !saving.sending && changedUnder(field, typed, value) ? { value: field.value } : null,
      save: waits && value !== undefined ? () => start(value, true) : null,
    },
  };
};

/** The control of a setting that saves by itself, with Save for one that has a button, and why what was typed is not sent. */
export const SavingControl = ({
  invalid,
  unfinished,
  save,
  under,
  ...control
}: Omit<ReturnType<typeof useSettingEdit>['control'], 'field'> &
  Pick<Parameters<typeof SettingControl>[0], 'field'>): ReactNode => (
  <>
    <SettingControl {...control} />
    {invalid && (
      <Failed
        focus={false}
        message={text('ui.settings.not-number', {
          key: control.field.path.join('.'),
          kind: typedIn(control.draft).kind,
        })}
      />
    )}
    {unfinished && (
      <Text size="sm" c="dimmed" role="status">
        {text('ui.settings.unfinished')}
      </Text>
    )}
    {under !== null && <ChangedUnder value={under.value} />}
    {save !== null && (
      <Group>
        <Button size="xs" disabled={control.disabled} onClick={save}>
          {text('ui.settings.save')}
        </Button>
      </Group>
    )}
  </>
);

// The kinds of control that need a row's width.
const WIDE: ReadonlySet<FieldDraft['kind']> = new Set(['list', 'map', 'table', 'risk', 'fields', 'token', 'none']);
/** Whether the control of a setting needs its row's width. */
export const isWide = (draft: FieldDraft): boolean => WIDE.has(typedIn(draft).kind);

interface SettingProps {
  client: Api;
  read: SettingsRead;
  field: SettingField;
  scope: 'user' | 'host';
  /** Whether the address names it. */
  current: boolean;
}

// Saves a setting of the user config or of host.json.
const saveOf =
  (client: Api, queries: QueryClient, { read, field, scope }: Omit<SettingProps, 'client' | 'current'>): Save =>
  (value, over) =>
    whileHeld(client, { path: field.path, scope, clone: undefined }, over, () =>
      inOrder(settingWrites(read, scope, { ...field, value: over ?? field.value }, value), (one) =>
        saveSetting(client, queries, { ...one, scope }),
      ),
    );

// The control of a setting and its change, with what applies without the setting.
const useSetting = (client: Api, { read, field, scope }: Omit<SettingProps, 'client' | 'current'>) => {
  const queries = useQueryClient();
  const changing = {
    ...field,
    inherited: holdsEntries(field) || field.hidden ? undefined : defaultOf(field),
    applies: appliesWithout(read, field),
    title: field.node.title,
    levels: valueAt(read.values.user, ['autonomy', 'levels']),
  };
  return { changing, ...useSettingEdit(changing, shownOf(field), saveOf(client, queries, { read, field, scope })) };
};

// A setting of the user config or of host.json in one row: what it does, its typed control, what the file holds, what sets it over that and the link back to the default; a looser change asks first.
const Setting = ({ client, read, field, scope, current }: SettingProps): ReactNode => {
  const { changing, control, ...change } = useSetting(client, { read, field, scope });
  const { asked, saving, start, confirm, cancel } = change;
  const id = useId();
  const key = field.path.join('.');
  const { description, ...node } = control.field.node;
  const beside = useHostRule(key);
  return (
    <SettingLine label={key} current={current}>
      <SettingParts
        name={<SettingName id={id} title={field.node.title} settingKey={key} />}
        about={description}
        beside={beside}
        wide={isWide(control.draft)}
        state={<State read={read} field={field} scope={scope} />}
        question={
          asked !== null && (
            <Ask field={changing} scope={scope} asked={asked} confirm={confirm} cancel={cancel}>
              <LevelCount client={client} path={field.path} level={asked.to} />
            </Ask>
          )
        }
        back={
          settingActions(field, undefined).showRemove &&
          !holdsEntries(field) && (
            <BackLink
              name={key}
              back={{ origin: 'default', value: field.node.default }}
              disabled={saving.sending || asked !== null}
              onClick={() => start(null)}
            />
          )
        }
      >
        <SavingControl
          {...control}
          field={{ ...control.field, node, headedBy: namedBy(id), command: setCommand(scope, key) }}
        />
      </SettingParts>
      {asked === null && <Outcome change={change} field={field} scope={scope} />}
    </SettingLine>
  );
};

/** What frames the rows of a group's `fields`, which `rowsOf` gives; it may show some in rows of its own. */
export type Frame = (group: {
  fields: readonly SettingField[];
  rowsOf: (fields: readonly SettingField[]) => ReactNode;
  /** The key the address names. */
  current: string | undefined;
  forceOpen: boolean;
}) => ReactNode;

interface SectionProps {
  client: Api;
  read: SettingsRead;
  name: string;
  fields: SettingField[];
  forceOpen: boolean;
  /** What edits the group in place of a control per setting. */
  block?: ReactNode;
  /** What shows the group's rows in a frame of its own. */
  frame?: Frame | undefined;
  actionsOf: (field: SettingField) => ReactNode;
  isCurrent: (field: SettingField) => boolean;
}

// The Agents tab is the one editor of models.
const ModelsLink = (): ReactNode => (
  <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ tab: 'agents' }} {...props} />}>
    {text('ui.settings.models-link')}
  </Anchor>
);

// The Guards tab edits the guard's rules, so their row only counts those the config sets.
const GuardRules = ({ read }: { read: SettingsRead }): ReactNode => {
  const id = useId();
  const field = settingFields(read, 'user').find((one) => isOfGuardRules(one));
  if (field === undefined) return null;
  return (
    <Stack gap={4} align="stretch" role="group" aria-label="guard.rules">
      <SettingName id={id} title={field.node.title} settingKey="guard.rules" />
      <Text size="sm" c="dimmed">
        {guardRulesText(field.value)}
      </Text>
      <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ tab: 'guards' }} {...props} />}>
        {text('ui.settings.guards-link')}
      </Anchor>
    </Stack>
  );
};

/** The link to the Triggers page, which edits the triggers, of the picked clone. */
export const TriggersLink = (): ReactNode => {
  const search = cloneQuery(use(CloneContext));
  return (
    <Anchor size="sm" renderRoot={(props) => <Link to="/triggers" search={search} {...props} />}>
      {text('ui.settings.triggers-link')}
    </Anchor>
  );
};

/** Whether the setting is the guard rules or of one of them, which the Guards tab edits. */
export const isOfGuardRules = ({ path }: SettingField): boolean => path[0] === 'guard' && path[1] === 'rules';

// What leads from a section to the page or tab that edits the settings it leaves out.
const OtherEditor = ({ name, read }: { name: string; read: SettingsRead }): ReactNode => {
  if (name === 'flow') return <TriggersLink />;
  return name === 'guard' && <GuardRules read={read} />;
};

// How many of a section's rows are set, blank for one that shows only its link.
const countOf = (rows: readonly SettingField[]): string => {
  const [section] = settingSections(rows);
  return section === undefined ? '' : text('ui.settings.section-count', { set: section.setCount, total: rows.length });
};

const isSame = (one: SettingField, other: SettingField): boolean =>
  one.scope === other.scope && one.path.join('.') === other.path.join('.');

// The setting of the key `field`, of the user config first; null where no row of its own shows it, as with a group.
const rowOf = (
  read: SettingsRead,
  field: string | undefined,
  blocks: SettingsFormProps['blocks'],
): SettingField | null => {
  const named = [...settingFields(read, 'user'), ...settingFields(read, 'host')].find(
    ({ path }) => path.join('.') === field,
  );
  if (named === undefined || isActions(named) || isOfGuardRules(named) || onTriggersPage(named)) return null;
  const [top = ''] = named.path;
  return top === 'models' || Object.hasOwn(blocks, top) ? null : named;
};

// The rows of a section, none where it has no setting to show.
const Rows = ({
  client,
  read,
  rows,
  actionsOf,
  isCurrent,
}: Pick<SectionProps, 'client' | 'read' | 'actionsOf' | 'isCurrent'> & {
  rows: readonly SettingField[];
}): ReactNode =>
  rows.length > 0 && (
    <SettingLines>
      {rows.map((field) => {
        const key = field.path.join('.');
        if (isActions(field)) return <Fragment key={key}>{actionsOf(field)}</Fragment>;
        return <Setting key={key} client={client} read={read} field={field} scope="user" current={isCurrent(field)} />;
      })}
    </SettingLines>
  );

const keyOf = ({ path }: SettingField): string => path.join('.');

// The rows of a section in its frame.
const Framed = ({
  frame = ({ fields, rowsOf }) => rowsOf(fields),
  forceOpen,
  rows,
  ...props
}: Omit<SectionProps, 'name' | 'fields' | 'block'> & { rows: readonly SettingField[] }): ReactNode => {
  const current = rows.find(props.isCurrent);
  return frame({
    fields: rows,
    rowsOf: (some) => <Rows {...props} rows={some} />,
    current: current && keyOf(current),
    forceOpen,
  });
};

// Collapsible section for one top-level key, with its count, effects, description and fields.
const Section = ({ name, fields, block, ...props }: SectionProps): ReactNode => {
  const { read, forceOpen } = props;
  const id = `settings-${name}`;
  const top = settingSection(read.schema, name, 'user');
  const rows = fields.filter((field) => !onTriggersPage(field) && !isOfGuardRules(field));
  return (
    <FoldSection
      id={id}
      title={
        <>
          <Title order={2} size="h4" id={id}>
            <Code fz="inherit">{name}</Code>
          </Title>
          <Effects effects={fields[0]?.effects ?? []} />
        </>
      }
      note={countOf(rows)}
      forceOpen={forceOpen}
    >
      {top?.description !== undefined && fields.length > 1 && <Text size="sm">{top.description}</Text>}
      {name === 'models' ? <ModelsLink /> : block}
      {name !== 'models' && block === undefined && <Framed {...props} rows={rows} />}
      <OtherEditor name={name} read={read} />
    </FoldSection>
  );
};

// The search, and the switch that leaves only what is set.
const SettingFilter = ({
  query,
  search,
  setOnly,
  pick,
}: {
  query: string;
  search: (query: string) => void;
  setOnly: boolean;
  pick: (setOnly: boolean) => void;
}): ReactNode => (
  <Group gap="md" align="flex-end" wrap="wrap">
    <SettingSearch query={query} search={search} />
    <Switch
      label={text('ui.settings.set-only')}
      checked={setOnly}
      onChange={(event) => pick(event.currentTarget.checked)}
      pb={4}
    />
  </Group>
);

// The limits of this computer, also where their file is refused, which says so.
const HostLimits = ({
  client,
  read,
  limits,
  forceOpen,
  isCurrent,
}: Pick<SectionProps, 'client' | 'read' | 'forceOpen' | 'isCurrent'> & {
  limits: readonly SettingField[];
}): ReactNode =>
  (limits.length > 0 || read.host.error !== null) && (
    <HostSection read={read} fields={limits} forceOpen={forceOpen}>
      {(limit) => (
        <Setting
          key={limit.path.join('.')}
          client={client}
          read={read}
          field={limit}
          scope="host"
          current={isCurrent(limit)}
        />
      )}
    </HostSection>
  );

// Whether the search fits the first of `some` better than the first of `others`, each list its best match first.
const leads = ([some]: readonly SettingField[], [other]: readonly SettingField[], query: string): boolean =>
  some !== undefined && other !== undefined && searchRank(some, query) < searchRank(other, query);

interface SettingsFormProps {
  client: Api;
  read: SettingsRead;
  /** The setting whose row opens, or what the search starts with where none has this key. */
  field?: string | undefined;
  /** What edits a whole group, by its top-level key. */
  blocks: Partial<Record<string, ReactNode>>;
  /** What frames a group's rows, by its top-level key. */
  frames: Partial<Record<string, Frame>>;
  /** What edits the actions of a `watch` entry. */
  actionsOf: (field: SettingField) => ReactNode;
}

/**
 * The All settings tab, every setting of the user config: schema-driven typed inputs (toggle, enum, number, text, list),
 * searchable and collapsible sections and a set-only filter, saving at once with Undo through `cedarloom config set`, after a
 * question where the change is looser. A setting some project or organization sets itself names them. The limits of this computer,
 * which host.json holds, come last.
 */
export const SettingsForm = ({ client, read, field, blocks, frames, actionsOf }: SettingsFormProps): ReactNode => {
  const opened = rowOf(read, field, blocks);
  const [query, setQuery] = useState(opened === null ? (field ?? '') : '');
  const isCurrent = (one: SettingField): boolean => opened !== null && isSame(one, opened);
  const [setOnly, setSetOnly] = useState(false);
  const isLast = useIsLast();
  // The gates of several risks are changed as the one setting their row is.
  const isLastRow = (one: SettingField): boolean => {
    const gate = gateOf(one.path.join('.'));
    return isLast(gate === null ? one : { ...one, path: stepPath(gate.step) });
  };
  const visible = (scope: SettingScope): SettingField[] => {
    const all = settingFields(read, scope).map(namedStep);
    const shown = new Set(filterSettingFields(all, { query, setOnly }));
    // The setting changed last stays with its Undo, also once it is no longer set.
    return filterSettingFields(all, { query, setOnly: false }).filter((one) => shown.has(one) || isLastRow(one));
  };
  const user = visible('user');
  const sections = settingSections(user);
  const host = visible('host');
  const forceOpen = query.trim() !== '';
  const hostSection = (
    <HostLimits client={client} read={read} limits={host} forceOpen={forceOpen} isCurrent={isCurrent} />
  );
  const hostFirst = leads(host, user, query);
  return (
    <Stack gap="md">
      <Text>{text('ui.settings.all')}</Text>
      <SettingFilter query={query} search={setQuery} setOnly={setOnly} pick={setSetOnly} />
      {sections.length + host.length === 0 && <Text c="dimmed">{text('ui.settings.no-matches')}</Text>}
      {hostFirst && hostSection}
      {sections.map(({ name, fields }) => (
        <Section
          key={name}
          client={client}
          read={read}
          name={name}
          fields={fields}
          forceOpen={forceOpen}
          block={blocks[name]}
          frame={frames[name]}
          actionsOf={actionsOf}
          isCurrent={isCurrent}
        />
      ))}
      {!hostFirst && hostSection}
    </Stack>
  );
};
