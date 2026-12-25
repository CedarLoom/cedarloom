import './scope-settings.css';
import type {
  AgentSetup,
  ConfigLayer,
  ConfigScope,
  FeatureStates,
  JsonValue,
  SettingField,
  SettingsRead,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { RoleCards } from './agents.tsx';
import type { Api } from './api.ts';
import { BackLink, settingText } from './back-link.tsx';
import type { FeatureRow } from './feature-rows.ts';
import { FeatureGroups } from './features.tsx';
import { FoldSection } from './fold-section.tsx';
import { text } from './message.ts';
import {
  type Back,
  backFrom,
  matches,
  type Place,
  SETTING_GROUPS,
  type SettingGroup,
  type SettingRow,
  valueAt,
} from './setting-rows.ts';
import { holdsEntries, settingWrite, settingWrites } from './setting-map.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { SettingSearch } from './setting-search.tsx';
import {
  AskWrite,
  Effects,
  initialDraft,
  inOrder,
  Outcome,
  SavingControl,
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
  const taken = field.value === undefined && !ITEMS.has(kind) && kind !== 'json' ? value : field.value;
  return { ...field, value: taken };
};

// The setting's control, which saves by itself and is named by its row's heading, and Close.
const Editor = ({
  control,
  headedBy,
  close,
}: {
  control: ReturnType<typeof useSettingEdit>['control'];
  headedBy: string;
  close: () => void;
}): ReactNode => (
  <Stack gap="xs">
    <SavingControl {...control} field={{ ...control.field, headedBy }} />
    <Group gap="xs">
      <Button size="xs" variant="default" disabled={control.disabled} onClick={close}>
        {text('ui.settings.close')}
      </Button>
    </Group>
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
  read: SettingsRead;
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

// Change and the link back of a setting the picked place can hold, with the editor, the question before a change and its outcome below the row.
const Changes = ({
  row,
  field,
  read,
  place,
  save,
  preview,
  headedBy,
  children,
}: Omit<PanelProps, 'owner'> & {
  row: SettingRow;
  field: SettingField;
  headedBy: string;
  children: (actions: ReactNode, below: ReactNode, open: boolean) => ReactNode;
}): ReactNode => {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(0);
  const close = (): void => {
    setOpen(false);
    setLeft((now) => now + 1);
  };
  const { control, drop, ...change } = useSettingEdit(
    field,
    startOf(field, row),
    (value) => inOrder(settingWrites(read, place, field, value), (one) => save(row, one)),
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
  const actions = { name: row.id, back, open, busy: control.disabled, refocus: left, toggle, reset: () => start(null) };
  const ask = { field, scope: place, send: confirm, cancel };
  return children(
    <Actions {...actions} />,
    <>
      {open && <Editor control={control} headedBy={headedBy} close={leave} />}
      {asked !== null && <AskWrite {...ask} write={settingWrite(read, place, field, asked.value)} />}
      {asked === null ? <Outcome change={change} field={field} scope={place} /> : preview?.(row, asked.value)}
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
                {text('ui.project.copy', { value: typeof copy === 'string' ? copy : JSON.stringify(copy) })}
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
  return (
    <Changes row={row} field={field} {...panel} headedBy={namedBy(nameId)}>
      {shown}
    </Changes>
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
  { client, clone, query, ...panel }: PanelProps & Omit<SettingsProps, 'rows' | 'field'> & { query: string },
  group: SettingGroup,
  rows: readonly SettingRow[],
): ReactNode => {
  const { read, place } = panel;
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
  return rows.length === 0 ? null : (
    <div>
      {rows.map((row) => (
        <Row key={`${place} ${row.id}`} row={row} {...panel} />
      ))}
      {group === 'flows' && <TriggersLink />}
    </div>
  );
};

interface SettingsProps extends PanelProps {
  client: Api;
  rows: readonly SettingRow[];
  /** The models and features of the clone; null without one. */
  clone: CloneReads | null;
  /** The key the search starts with. */
  field: string | undefined;
}

// The groups that start open; a search opens every one.
const OPEN: ReadonlySet<SettingGroup> = new Set(['work', 'merging']);

/** The settings of a project or an organization by group, each with its value, where that comes from, Change and the link back, and a search over them. */
export const ScopeSettings = ({ rows, field, ...rest }: SettingsProps): ReactNode => {
  const [query, setQuery] = useState(field ?? '');
  const shown = rows.filter(({ id, title, description }) => matches(query, id, title, description));
  return (
    <Stack gap="md">
      <SettingSearch query={query} search={setQuery} />
      {SETTING_GROUPS.map((group) => {
        const own = shown.filter((row) => row.group === group);
        const body = groupBody({ ...rest, query }, group, own);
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
