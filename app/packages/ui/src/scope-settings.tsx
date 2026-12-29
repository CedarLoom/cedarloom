import './scope-settings.css';
import type {
  AgentSetup,
  ConfigLayer,
  ConfigScope,
  FeatureStates,
  JsonValue,
  SettingField,
  SettingOverrides,
  SettingsRead,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, use, useEffect, useId, useRef, useState } from 'react';
import { RoleCards } from './agents.tsx';
import type { Api } from './api.ts';
import { useAskedChange } from './asked-change.tsx';
import { PlaceActions } from './autonomy-actions.tsx';
import { BackLink, settingText } from './back-link.tsx';
import { CloneContext } from './config-clone.ts';
import type { FeatureRow } from './feature-rows.ts';
import { FeatureGroups } from './features.tsx';
import { FoldSection } from './fold-section.tsx';
import { text } from './message.ts';
import {
  type Back,
  backFrom,
  isIdleGate,
  matches,
  type Place,
  SETTING_GROUPS,
  type SettingGroup,
  type SettingRow,
  unreviewedRisks,
  valueAt,
} from './setting-rows.ts';
import { holdsEntries, settingWrite, settingWrites } from './setting-map.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { SettingSearch } from './setting-search.tsx';
import { AskWrite, inOrder, Outcome, type Save, whileHeld } from './setting-change.tsx';
import {
  Effects,
  IdleGates,
  initialDraft,
  isActions,
  SavingControl,
  setCommand,
  TriggersLink,
  useSettingEdit,
} from './settings-form.tsx';

/** Makes the write of a row's setting, null to remove it, at the picked place; its refusal, or null once made. */
export type SaveRow = (row: SettingRow, write: ReturnType<typeof settingWrite>) => Promise<string | null>;

// Where a value comes from, as seen from the page of `owner` or of one of its repositories.
const originText = (origin: ConfigLayer, owner: string, place: Place): string =>
  text('ui.project.origin', { origin: origin === 'owner' && place === 'owner' ? 'here' : origin, owner });

// A setting's value, one with parts of its own as its config writes it.
const Value = ({ name, value }: { name: string; value: JsonValue | undefined }): ReactNode => {
  if (value === undefined) return text('ui.project.unset');
  const shown = settingText(name, value);
  return shown.startsWith('{') || shown.startsWith('[') ? <Code>{shown}</Code> : shown;
};

// The kinds of control that hold several items, which are often changed one by one.
const ITEMS: ReadonlySet<string> = new Set(['list', 'map', 'table']);

const kindOf = (field: SettingField) => initialDraft(field).kind;

// The control starts from the place's own value, else from a single value in effect; items start empty, as most add to the other layers'.
const startOf = (field: SettingField, { value }: SettingRow): SettingField => {
  const kind = kindOf(field);
  const taken = field.value === undefined && !ITEMS.has(kind) && kind !== 'none' ? value : field.value;
  return { ...field, value: taken };
};

const Close = ({ disabled, close }: { disabled: boolean; close: () => void }): ReactNode => (
  <Group gap="xs">
    <Button size="xs" variant="default" disabled={disabled} onClick={close}>
      {text('ui.settings.close')}
    </Button>
  </Group>
);

// The setting's control, which saves by itself and is named by its row's heading, and Close.
const Editor = ({
  control,
  headedBy,
  command,
  close,
}: {
  control: ReturnType<typeof useSettingEdit>['control'];
  headedBy: string;
  command: string;
  close: () => void;
}): ReactNode => (
  <Stack gap="xs">
    <SavingControl {...control} field={{ ...control.field, headedBy, command }} />
    <Close disabled={control.disabled} close={close} />
  </Stack>
);

// Why the picked place cannot hold the setting: its other place can, or the user config decides it for every repository.
const Elsewhere = ({ row, place }: { row: SettingRow; place: Place }): ReactNode =>
  row.entry === null ? (
    <Text size="xs" c="dimmed">
      {text('ui.project.elsewhere', { place })}
    </Text>
  ) : (
    <Text size="xs" c="dimmed">
      {text('ui.project.for-every')}{' '}
      <Anchor size="xs" renderRoot={(props) => <Link to="/settings" search={{ key: row.id }} {...props} />}>
        {text('ui.view', { view: 'settings' })}
      </Anchor>
    </Text>
  );

interface PanelProps {
  client: Api;
  read: SettingsRead;
  /** The path of the `watch` entry whose settings show; null without one. */
  entry: readonly string[] | null;
  owner: string;
  place: Place;
  save: SaveRow;
  /** What shows under the question before a row gets `value`, null for nothing. */
  preview?: (row: SettingRow, value: JsonValue) => ReactNode;
}

// The button that opens the editor, which takes the focus back as the editor closes, and the link back for a value the place holds.
const Actions = ({
  name,
  back,
  open,
  busy,
  refocus,
  toggle,
  reset,
}: {
  name: string;
  /** What applies without the place's value; null where it holds none. */
  back: Back | null;
  open: boolean;
  busy: boolean;
  /** Counts the times the editor closed, each of which moves the focus here unless it is elsewhere. */
  refocus: number;
  toggle: () => void;
  reset: () => void;
}): ReactNode => {
  const change = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (refocus > 0 && document.activeElement === document.body) change.current?.focus();
  }, [refocus]);
  return (
    <>
      <Button
        ref={change}
        size="compact-xs"
        variant="default"
        aria-expanded={open}
        aria-label={text('ui.project.change', { name })}
        disabled={busy}
        onClick={toggle}
      >
        {text('ui.project.change', { name: 'none' })}
      </Button>
      {back !== null && <BackLink name={name} back={back} disabled={busy} onClick={reset} />}
    </>
  );
};

interface ChangesProps extends Omit<PanelProps, 'owner'> {
  row: SettingRow;
  field: SettingField;
  headedBy: string;
  children: (actions: ReactNode, below: ReactNode, open: boolean) => ReactNode;
}

// Whether a row's editor is open, and the times it closed.
const useOpen = () => {
  const [open, setOpen] = useState(false);
  const [refocus, setRefocus] = useState(0);
  const close = (): void => {
    setOpen(false);
    setRefocus((now) => now + 1);
  };
  return { open, setOpen, refocus, close };
};

// Where a row is set, as a `cedarloom config set` names it: in the `watch` entry of the user config, or at the picked place.
const commandOf = ({ row, field, entry, place }: Pick<ChangesProps, 'row' | 'field' | 'entry' | 'place'>): string =>
  row.entry === null
    ? setCommand(place, field.path.join('.'))
    : setCommand('user', [...(entry ?? []), ...field.path].join('.'));

// Change and the link back of the actions of a `watch` entry or of cedarloom.json, with their table below the row.
const ActionsChanges = ({ client, row, field, read, entry, save, headedBy, children }: ChangesProps): ReactNode => {
  const { open, setOpen, refocus, close } = useOpen();
  const at = entry ?? [];
  const ofEntry = row.entry !== null;
  const change = useAskedChange(client, field, {
    clone: use(CloneContext),
    heldIn: ({ user, project }) => (ofEntry ? valueAt(user, [...at, ...field.path]) : valueAt(project, field.path)),
    write: (_over, value) => save(row, { path: field.path, value }),
  });
  const reset = (): void => {
    setOpen(true);
    change.start(null);
  };
  const back = field.value === undefined ? null : row.back;
  const actions = { name: row.id, back, open, busy: change.busy, refocus, toggle: () => setOpen((now) => !now), reset };
  return children(
    <Actions {...actions} />,
    open && (
      <Stack gap="xs">
        <PlaceActions
          read={read}
          field={field}
          of={
            ofEntry
              ? { kind: 'entry', path: at }
              : { kind: 'project', path: at, level: valueAt(read.values.project, ['autonomy', 'level']) }
          }
          keyName={row.id}
          headedBy={headedBy}
          change={change}
        />
        <Close disabled={change.busy} close={close} />
      </Stack>
    ),
    open,
  );
};

// Saves a row's setting, in its `watch` entry of the user config or at the picked place.
const saveOf =
  ({
    client,
    clone,
    row,
    field,
    read,
    entry,
    place,
    save,
  }: Omit<ChangesProps, 'headedBy' | 'children' | 'preview'> & { clone: string | undefined }): Save =>
  (value, over) =>
    whileHeld(
      client,
      row.entry === null
        ? { path: field.path, scope: place, clone }
        : { path: [...(entry ?? []), ...field.path], scope: 'user', clone },
      over,
      () =>
        inOrder(settingWrites(read, place, { ...field, value: over ?? field.value }, value), (one) => save(row, one)),
    );

// Change and the link back of a setting the picked place can hold, with the editor, the question before a change and its outcome below the row.
const Changes = ({
  client,
  row,
  field,
  read,
  entry,
  place,
  save,
  preview,
  headedBy,
  children,
}: ChangesProps): ReactNode => {
  const { open, setOpen, refocus, close } = useOpen();
  const clone = use(CloneContext);
  const { control, drop, ...change } = useSettingEdit(
    { ...field, scope: place },
    startOf(field, row),
    saveOf({ client, clone, row, field, read, entry, place, save }),
    // A switch turned on often gets another value.
    ITEMS.has(kindOf(field)) || kindOf(field) === 'offOr' ? undefined : close,
  );
  const { asked, start, confirm, cancel, reset } = change;
  const toggle = (): void => {
    reset();
    drop();
    setOpen((now) => !now);
  };
  const leave = (): void => {
    drop();
    close();
  };
  const back = field.value === undefined || holdsEntries(field) ? null : row.back;
  const actions = { name: row.id, back, open, busy: control.disabled, refocus, toggle, reset: () => start(null) };
  const ask = { field, scope: place, send: confirm, cancel };
  return children(
    <Actions {...actions} />,
    <>
      {open && (
        <Editor control={control} headedBy={headedBy} command={commandOf({ row, field, entry, place })} close={leave} />
      )}
      {asked === null ? (
        <Outcome change={change} field={field} scope={place} />
      ) : (
        <AskWrite {...ask} write={settingWrite(read, place, field, asked.value)}>
          {preview?.(row, asked.value)}
        </AskWrite>
      )}
    </>,
    open,
  );
};

// One setting: its title and key, its description, its value and where that comes from, Change and the link back.
const Row = ({ row, owner, ...panel }: PanelProps & { row: SettingRow }): ReactNode => {
  const { id, title, field, value, origin, description, copy } = row;
  const { place } = panel;
  const nameId = useId();
  const shown = (actions: ReactNode, below: ReactNode, open: boolean): ReactNode => (
    <div className="setting-row" role="group" aria-label={id}>
      <Stack gap="xs">
        <div className="setting-row-main">
          <div className="setting-row-name">
            <SettingName id={nameId} title={title} settingKey={id}>
              <Effects effects={field?.effects ?? []} />
            </SettingName>
            {!open && description !== undefined && (
              <Text size="xs" c="dimmed">
                {description}
              </Text>
            )}
          </div>
          <div className="setting-row-value">
            <Text component="div" size="sm" fw={500}>
              <Value name={id} value={value} />
            </Text>
            <Text size="xs" c="dimmed">
              {originText(origin, owner, place)}
            </Text>
            {copy !== undefined && (
              <Text size="xs" c="dimmed">
                {text('ui.project.copy', { value: settingText(id, copy) })}
              </Text>
            )}
          </div>
          <div className="setting-row-actions">{actions}</div>
        </div>
        {below}
      </Stack>
    </div>
  );
  if (field === null) return shown(null, <Elsewhere row={row} place={place} />, false);
  const Edited = isActions(field) ? ActionsChanges : Changes;
  return (
    <Edited row={row} field={field} {...panel} headedBy={namedBy(nameId)}>
      {shown}
    </Edited>
  );
};

/** The reads of a clone that the models and the features need. */
export interface CloneReads {
  setup: AgentSetup;
  features: FeatureStates;
}

// What applies of a feature once `place` no longer switches it, null where it does not.
const featureBack =
  (read: SettingsRead, { features }: FeatureStates, place: Place) =>
  ({ key, feature }: FeatureRow): Back | null => {
    const path = key?.split('.') ?? [];
    return key === null || valueAt(read.values[place], path) === undefined
      ? null
      : backFrom(read, place, path, features[feature]?.default);
  };

// What `place` holds of a feature's switch, null for nothing: the features are read again before the settings after a switch.
const featureHeld =
  (read: SettingsRead, place: Place) =>
  ({ key, on, source }: { key: string; on: boolean; source: ConfigScope | null }): boolean | null => {
    const held = source === place ? on : valueAt(read.values[place], key.split('.'));
    return typeof held === 'boolean' ? held : null;
  };

// What a group holds under the search: its rows, or the cards of the models or the features of a clone; null for nothing.
const groupBody = (
  {
    clone,
    query,
    idle,
    ...panel
  }: PanelProps & Omit<SettingsProps, 'rows' | 'field' | 'others'> & { query: string; idle: readonly string[] },
  group: SettingGroup,
  rows: readonly SettingRow[],
): ReactNode => {
  const { client, read, place } = panel;
  if (group === 'models' || group === 'features') {
    if (clone === null) return null;
    return group === 'models' ? (
      <RoleCards client={client} setup={clone.setup} settings={read} scope={place} query={query} />
    ) : (
      <FeatureGroups
        key={place}
        client={client}
        states={clone.features}
        read={read}
        scope={place}
        backOf={featureBack(read, clone.features, place)}
        heldOf={featureHeld(read, place)}
        query={query}
      />
    );
  }
  const idleHere = group === 'flows' ? idle : [];
  return rows.length === 0 && idleHere.length === 0 ? null : (
    <div>
      {rows.map((row) => (
        <Row key={`${place} ${row.id}`} row={row} {...panel} />
      ))}
      <IdleGates idle={idleHere} />
      {group === 'flows' && <TriggersLink />}
    </div>
  );
};

interface SettingsProps extends PanelProps {
  rows: readonly SettingRow[];
  /** The models and features of the clone; null without one. */
  clone: CloneReads | null;
  /** What other repositories the settings reach set themselves. */
  others?: SettingOverrides['overrides'];
  /** The key the search starts with. */
  field: string | undefined;
}

// The groups that start open; a search opens every one.
const OPEN: ReadonlySet<SettingGroup> = new Set(['work', 'merging']);

/** The settings of a project or an organization by group, each with its value, where that comes from, Change and the link back, and a search over them. */
export const ScopeSettings = ({ rows, others = [], field, ...rest }: SettingsProps): ReactNode => {
  const [query, setQuery] = useState(field ?? '');
  const idle = unreviewedRisks(rest.read, others);
  const found = rows.filter(({ id, title, description }) => matches(query, id, title, description));
  const shown = found.filter(({ id }) => !isIdleGate(idle, id));
  return (
    <Stack gap="md">
      <SettingSearch query={query} search={setQuery} />
      {SETTING_GROUPS.map((group) => {
        const own = shown.filter((row) => row.group === group);
        const body = groupBody({ ...rest, query, idle: shown.length < found.length ? idle : [] }, group, own);
        const id = `setting-group-${group}`;
        return body === null ? null : (
          <FoldSection
            key={group}
            id={id}
            title={
              <Title order={2} size="h4" id={id}>
                {text('ui.project.group', { group })}
              </Title>
            }
            note={
              own.length === 0
                ? ''
                : text('ui.settings.section-count', {
                    set: own.filter((row) => row.field?.value !== undefined).length,
                    total: own.length,
                  })
            }
            startOpen={OPEN.has(group)}
            forceOpen={query.trim() !== ''}
          >
            {body}
          </FoldSection>
        );
      })}
    </Stack>
  );
};
