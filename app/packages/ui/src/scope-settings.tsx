import './scope-settings.css';
import type { AgentSetup, ConfigLayer, FeatureStates, JsonValue, SettingField, SettingsRead } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { RoleCards } from './agents.tsx';
import type { Api } from './api.ts';
import { BackLink, valueText } from './back-link.tsx';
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
import { type FieldDraft, SettingControl } from './setting-control.tsx';
import { draftKind, mapOf } from './setting-draft.ts';
import { Ask, currentDraftValue, Effects, initialDraft, Outcome, useSettingChange } from './settings-form.tsx';

/** Saves `value` of a row's setting, or removes it with null, at the picked place; its refusal, or null once made. */
export type SaveRow = (row: SettingRow, field: SettingField, value: JsonValue) => Promise<string | null>;

// Where a value comes from, as seen from the page of `owner` or of one of its repositories.
const originText = (origin: ConfigLayer, owner: string, place: Place): string =>
  text('ui.project.origin', { origin: origin === 'owner' && place === 'owner' ? 'here' : origin, owner });

// A setting's value, one with parts of its own as its config writes it.
const Value = ({ value }: { value: JsonValue | undefined }): ReactNode => {
  if (value === undefined) return text('ui.project.unset');
  const shown = valueText(value);
  return shown.startsWith('{') || shown.startsWith('[') ? <Code>{shown}</Code> : shown;
};

// The control starts from the place's own value, else from a single value in effect; a list starts empty, as most add to the other layers'.
const startOf = (field: SettingField, { value }: SettingRow): FieldDraft => {
  const kind = mapOf(field.node) === null ? draftKind(field.node) : 'json';
  const taken = field.value === undefined && kind !== 'list' && kind !== 'json' ? value : field.value;
  return initialDraft({ ...field, value: taken });
};

// The setting's control with Save, once it holds another value than the place, and Cancel.
const Editor = ({
  row,
  field,
  disabled,
  save,
  close,
}: {
  row: SettingRow;
  field: SettingField;
  disabled: boolean;
  save: (value: JsonValue) => void;
  close: () => void;
}): ReactNode => {
  const [draft, setDraft] = useState<FieldDraft>(() => startOf(field, row));
  const value = currentDraftValue(field, draft);
  const changed = value !== undefined && JSON.stringify(value) !== JSON.stringify(field.value);
  return (
    <Stack gap="xs">
      <SettingControl field={field} draft={draft} disabled={disabled} onChange={setDraft} />
      <Group gap="xs">
        <Button size="xs" disabled={disabled || !changed} onClick={() => value !== undefined && save(value)}>
          {text('ui.settings.save')}
        </Button>
        <Button size="xs" variant="default" disabled={disabled} onClick={close}>
          {text('ui.feature.cancel')}
        </Button>
      </Group>
    </Stack>
  );
};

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
  owner: string;
  place: Place;
  save: SaveRow;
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
  /** Counts the times the editor was left, each of which moves the focus here. */
  refocus: number;
  toggle: () => void;
  reset: () => void;
}): ReactNode => {
  const change = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (refocus > 0) change.current?.focus();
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
  place,
  save,
  children,
}: Pick<PanelProps, 'place' | 'save'> & {
  row: SettingRow;
  field: SettingField;
  children: (actions: ReactNode, below: ReactNode, open: boolean) => ReactNode;
}): ReactNode => {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(0);
  const { saving, asked, start, send, cancel } = useSettingChange(
    field,
    (value) => save(row, field, value),
    () => setOpen(false),
  );
  const busy = saving.sending || asked !== null;
  const leave = (): void => {
    cancel();
    setOpen(false);
    setLeft((now) => now + 1);
  };
  const toggle = (): void => {
    saving.reset();
    setOpen((now) => !now);
  };
  const back = field.value === undefined ? null : row.back;
  const actions = { name: row.id, back, open, busy, refocus: left, toggle, reset: () => start(null) };
  return children(
    <Actions {...actions} />,
    <>
      {open && <Editor row={row} field={field} disabled={busy} save={start} close={leave} />}
      {asked !== null && (
        <Ask field={field} scope={place} value={asked.value} send={() => void send(asked.value)} cancel={leave} />
      )}
      <Outcome saved={saving.data} failed={saving.error} field={field} scope={place} />
    </>,
    open,
  );
};

// One setting: its name and description, its value and where that comes from, Change and the link back.
const Row = ({ row, owner, place, save }: PanelProps & { row: SettingRow }): ReactNode => {
  const { id, field, value, origin, description, copy } = row;
  const shown = (actions: ReactNode, below: ReactNode, open: boolean): ReactNode => (
    <div className="setting-row" role="group" aria-label={id}>
      <Stack gap="xs">
        <div className="setting-row-main">
          <div className="setting-row-name">
            <Group gap="xs">
              <Code fw={600} fz="sm">
                {id}
              </Code>
              <Effects effects={field?.effects ?? []} />
            </Group>
            {!open && description !== undefined && (
              <Text size="xs" c="dimmed">
                {description}
              </Text>
            )}
          </div>
          <div className="setting-row-value">
            <Text component="div" size="sm" fw={500}>
              <Value value={value} />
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
    <Changes row={row} field={field} place={place} save={save}>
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

// What a group holds under the search: its rows, or the cards of the models or the features of a clone; null for nothing.
const groupBody = (
  { client, read, clone, query, ...panel }: PanelProps & Omit<SettingsProps, 'rows' | 'field'> & { query: string },
  group: SettingGroup,
  rows: readonly SettingRow[],
): ReactNode => {
  const { place } = panel;
  if (group === 'models' || group === 'features') {
    if (clone === null) return null;
    return group === 'models' ? (
      <RoleCards client={client} setup={clone.setup} settings={read} scope={place} query={query} />
    ) : (
      <FeatureGroups
        key={place}
        client={client}
        states={clone.features}
        scope={place}
        backOf={featureBack(read, clone.features, place)}
        query={query}
      />
    );
  }
  return rows.length === 0 ? null : (
    <div>
      {rows.map((row) => (
        <Row key={`${place} ${row.id}`} row={row} {...panel} />
      ))}
    </div>
  );
};

interface SettingsProps extends PanelProps {
  client: Api;
  read: SettingsRead;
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
  const shown = rows.filter(({ id, description }) => matches(query, id, description));
  return (
    <Stack gap="md">
      <TextInput
        label={text('ui.settings.search')}
        placeholder={text('ui.settings.search-placeholder')}
        size="xs"
        maw={320}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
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
