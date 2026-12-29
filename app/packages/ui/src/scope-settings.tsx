import {
  type ActionsOf,
  type AgentSetup,
  type ConfigScope,
  type FeatureStates,
  type JsonValue,
  sameSaved,
  type SettingField,
  type SettingOverrides,
  type SettingsRead,
} from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, use, useEffect, useId, useRef, useState } from 'react';
import { RoleCards } from './agents.tsx';
import type { Api } from './api.ts';
import { PlaceActions, usePlaceActions } from './autonomy-actions.tsx';
import { LevelCount } from './autonomy-replay.tsx';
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
import { holdsEntries, type settingWrite, settingWrites } from './setting-map.ts';
import { namedBy, SettingName } from './setting-name.tsx';
import { SettingSearch } from './setting-search.tsx';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { OriginText, TurnedOff } from './setting-origin.tsx';
import { isLooser } from './setting-rank.ts';
import { Ask, inOrder, Outcome, type Save, whileHeld } from './setting-change.tsx';
import {
  Effects,
  IdleGates,
  initialDraft,
  isActions,
  isWide,
  SavingControl,
  setCommand,
  TriggersLink,
  useSettingEdit,
} from './settings-form.tsx';
import { settingAt } from './settings-topics.ts';

/** Makes the write of a row's setting, null to remove it, at the picked place; its refusal, or null once made. */
export type SaveRow = (row: SettingRow, write: ReturnType<typeof settingWrite>) => Promise<string | null>;

// A setting's value, one with parts of its own as its config writes it; nothing where none applies.
const Value = ({ name, value }: { name: string; value: JsonValue | undefined }): ReactNode => {
  if (value === undefined) return null;
  const shown = settingText(name, value);
  return (
    <Text component="div" size="sm" fw={500}>
      {shown.startsWith('{') || shown.startsWith('[') ? <Code>{shown}</Code> : shown}
    </Text>
  );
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

// Why the picked place cannot hold the setting: its other place can, or the user config decides it for every repository.
const Elsewhere = ({ row, place }: { row: SettingRow; place: Place }): ReactNode =>
  row.entry === null ? (
    <Text size="xs" c="dimmed">
      {text('ui.project.elsewhere', { place })}
    </Text>
  ) : (
    <Text size="xs" c="dimmed">
      {text('ui.project.for-every')}{' '}
      <Anchor size="xs" renderRoot={(props) => <Link {...settingAt(row.id)} {...props} />}>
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
  /** The repository whose settings show, whose decisions a question counts; none for an organization. */
  repo?: string;
}

/** What a row shows of its setting: the control, the way back, and what stands below. */
interface Parts {
  control: ReactNode;
  back?: ReactNode;
  question?: ReactNode;
  below?: ReactNode;
}

interface ChangesProps extends Omit<PanelProps, 'owner'> {
  row: SettingRow;
  field: SettingField;
  headedBy: string;
  children: (parts: Parts) => ReactNode;
}

// Whether the table of actions is open, and the times it closed.
const useOpen = () => {
  const [open, setOpen] = useState(false);
  const [refocus, setRefocus] = useState(0);
  const close = (): void => {
    setOpen(false);
    setRefocus((now) => now + 1);
  };
  return { open, setOpen, refocus, close };
};

// The actions in force and the button that opens their table, which takes the focus back as the table closes.
const Opener = ({
  row,
  open,
  busy,
  refocus,
  toggle,
}: {
  row: SettingRow;
  open: boolean;
  busy: boolean;
  /** Counts the times the table closed, each of which moves the focus here unless it is elsewhere. */
  refocus: number;
  toggle: () => void;
}): ReactNode => {
  const change = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (refocus > 0 && document.activeElement === document.body) change.current?.focus();
  }, [refocus]);
  return (
    <Group justify="space-between" gap="xs">
      <Value name={row.id} value={row.value} />
      <Button
        ref={change}
        size="compact-sm"
        variant="default"
        aria-expanded={open}
        aria-label={text('ui.project.change', { name: row.id })}
        disabled={busy}
        onClick={toggle}
      >
        {text('ui.project.change', { name: 'none' })}
      </Button>
    </Group>
  );
};

// Where a row is set, as a `cedarloom config set` names it: in the `watch` entry of the user config, or at the picked place.
const commandOf = ({ row, field, entry, place }: Pick<ChangesProps, 'row' | 'field' | 'entry' | 'place'>): string =>
  row.entry === null
    ? setCommand(place, field.path.join('.'))
    : setCommand('user', [...(entry ?? []), ...field.path].join('.'));

// The actions of a `watch` entry or of cedarloom.json and the link back, with their table below the row.
const ActionsChanges = ({
  client,
  row,
  field,
  read,
  entry,
  save,
  repo,
  headedBy,
  children,
}: ChangesProps): ReactNode => {
  const { open, setOpen, refocus, close } = useOpen();
  const at = entry ?? [];
  const ofEntry = row.entry !== null;
  const of: ActionsOf = ofEntry
    ? { kind: 'entry', path: at }
    : { kind: 'project', path: at, level: valueAt(read.values.project, ['autonomy', 'level']) };
  const place = { field, user: read.values.user, of, repo, open };
  const { change, asked, question } = usePlaceActions(client, place, {
    clone: use(CloneContext),
    heldIn: ({ user, project }) => (ofEntry ? valueAt(user, [...at, ...field.path]) : valueAt(project, field.path)),
    write: (_over, value) => save(row, { path: field.path, value }),
  });
  const toggle = (): void => setOpen((now) => !now);
  return children({
    control: <Opener row={row} open={open} busy={change.busy} refocus={refocus} toggle={toggle} />,
    back: field.value !== undefined && (
      <BackLink name={row.id} back={row.back} disabled={change.busy} onClick={() => change.start(null)} />
    ),
    question,
    below: open && (
      <Stack gap="xs">
        <PlaceActions
          read={read}
          field={field}
          of={of}
          keyName={row.id}
          headedBy={headedBy}
          change={change}
          asked={asked}
        />
        <Group gap="xs">
          <Button size="xs" variant="default" disabled={change.busy} onClick={close}>
            {text('ui.settings.close')}
          </Button>
        </Group>
      </Stack>
    ),
  });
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
  }: Omit<ChangesProps, 'headedBy' | 'children' | 'repo'> & { clone: string | undefined }): Save =>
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

// What a control does not show: the items other layers add, a value another layer narrows, or what a switch that is off
// stands for.
const InForce = ({
  row,
  kind,
  shown,
}: {
  row: SettingRow;
  kind: ReturnType<typeof kindOf>;
  shown: JsonValue | undefined;
}): ReactNode =>
  (!sameSaved(shown, row.value) || (kind === 'offOr' && typeof row.value !== 'number')) && (
    <Value name={row.id} value={row.value} />
  );

// The control of a setting the picked place can hold, which saves by itself, the link back and the question before a change.
const Changes = ({
  client,
  row,
  field,
  read,
  entry,
  place,
  save,
  repo,
  headedBy,
  children,
}: ChangesProps): ReactNode => {
  const clone = use(CloneContext);
  const several = holdsEntries(field) || ITEMS.has(kindOf(field));
  const start = startOf(field, row);
  const changing = {
    ...field,
    scope: place,
    inherited: several || field.hidden ? undefined : row.back.value,
    title: row.title,
    levels: valueAt(read.values.user, ['autonomy', 'levels']),
  };
  const { control, ...change } = useSettingEdit(
    changing,
    start,
    saveOf({ client, clone, row, field, read, entry, place, save }),
  );
  const { asked, confirm, cancel } = change;
  const { description: _said, ...node } = control.field.node;
  return children({
    control: (
      <>
        <SavingControl
          {...control}
          field={{ ...control.field, node, headedBy, command: commandOf({ row, field, entry, place }) }}
        />
        <InForce row={row} kind={kindOf(field)} shown={start.value} />
      </>
    ),
    back: field.value !== undefined && !holdsEntries(field) && (
      <BackLink name={row.id} back={row.back} disabled={control.disabled} onClick={() => change.start(null)} />
    ),
    question: asked !== null && (
      <Ask field={changing} scope={place} asked={asked} confirm={confirm} cancel={cancel}>
        {repo !== undefined && <LevelCount client={client} path={field.path} level={asked.to} repo={repo} />}
      </Ask>
    ),
    below: asked === null && <Outcome change={change} field={field} scope={place} />,
  });
};

// One setting: its title and key, its description, its control with the value in force, where that comes from and the way back.
const Row = ({ row, owner, ...panel }: PanelProps & { row: SettingRow }): ReactNode => {
  const { id, title, field, value, origin, description, copy } = row;
  const { place, read } = panel;
  const nameId = useId();
  const own = field !== null && (field.value !== undefined || field.hidden);
  const shown = ({ control, back, question, below }: Parts): ReactNode => (
    <SettingLine label={id}>
      <SettingParts
        wide={field !== null && isWide(initialDraft(field))}
        name={
          <SettingName id={nameId} title={title} settingKey={id}>
            <Effects effects={field?.effects ?? []} />
          </SettingName>
        }
        about={description}
        state={
          <>
            <OriginText
              from={own ? 'here' : origin}
              owner={owner}
              looser={
                own &&
                isLooser(field.path, row.back.value, field.value, valueAt(read.values.user, ['autonomy', 'levels']))
              }
            />
            <TurnedOff settingKey={id} read={read} held={(key) => read.inEffect[key]} />
            {copy !== undefined && (
              <Text size="xs" c="dimmed">
                {text('ui.project.copy', { value: settingText(id, copy) })}
              </Text>
            )}
          </>
        }
        back={back}
        question={question}
      >
        {control}
      </SettingParts>
      {below}
    </SettingLine>
  );
  if (field === null)
    return shown({ control: <Value name={id} value={value} />, below: <Elsewhere row={row} place={place} /> });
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
      {rows.length > 0 && (
        <SettingLines>
          {rows.map((row) => (
            <Row key={`${place} ${row.id}`} row={row} {...panel} />
          ))}
        </SettingLines>
      )}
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
