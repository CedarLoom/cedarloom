import { addCandidate, type JsonValue, type SettingField } from '@cedarloom/core';
import {
  Button,
  Code,
  Group,
  NativeSelect,
  PasswordInput,
  Pill,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { type CandidateItem, CandidateList } from './role-candidates.tsx';
import {
  type DraftKind,
  listItemChoices,
  MODEL_GRADES,
  type MapEntry,
  type MapSchema,
  mapKeyFits,
  type RoleDraft,
  roleAllowsGrade,
  stringSuggestions,
} from './setting-draft.ts';

/** Draft state held by one `Setting` row: the control's kind and its input; undefined is a value the scope does not set. */
export type FieldDraft =
  | { kind: 'boolean'; value: boolean | undefined }
  | { kind: 'list'; items: string[] | undefined }
  | { kind: 'role'; role: RoleDraft }
  | { kind: 'map'; map: MapSchema; entries: MapEntry[] | undefined }
  | { kind: 'string'; text: string | undefined }
  | { kind: 'enum' | 'integer' | 'number' | 'json'; text: string };

const DEFAULT_AGENTS = ['claude', 'codex', 'antigravity', 'opencode'] as const;

const isRecord = (value: JsonValue | undefined): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const modelsInGradeTable = (table: JsonValue): string[] => {
  if (!isRecord(table)) return [];
  // An opencode grade lists several models.
  const models = Object.values(table)
    .flatMap((entry) => (Array.isArray(entry) ? entry : [entry]))
    .flatMap((row) => (isRecord(row) && typeof row['model'] === 'string' ? [row['model']] : []));
  return [...new Set(models)];
};

/** Extracts known models per agent from the user scope's `grades` map when present. */
export const knownModelsFromValues = (values: Record<string, JsonValue>): Record<string, string[]> => {
  const grades = values['grades'];
  if (!isRecord(grades)) return {};
  return Object.fromEntries(
    Object.entries(grades)
      .map(([agent, table]) => [agent, modelsInGradeTable(table)] as const)
      .filter(([, list]) => list.length > 0),
  );
};

// Label and optional English schema description for composite controls (list and model role).
const FieldHeading = ({ keyName, description }: { keyName: string; description: string | undefined }): ReactNode => (
  <>
    <Text fw={500} size="sm">
      <Code fz="inherit">{keyName}</Code>
    </Text>
    {description !== undefined && (
      <Text size="xs" c="dimmed">
        {description}
      </Text>
    )}
  </>
);

// Toggle input for boolean settings.
const BooleanControl = ({
  field,
  value,
  disabled,
  edit,
}: {
  field: SettingField;
  value: boolean | undefined;
  disabled: boolean;
  edit: (next: boolean) => void;
}): ReactNode => (
  <Switch
    label={<Code fz="inherit">{field.path.join('.')}</Code>}
    description={field.node.description}
    disabled={disabled}
    checked={value ?? field.node.default === true}
    onChange={(event) => edit(event.currentTarget.checked)}
  />
);

interface ListAddRowProps {
  keyName: string;
  choices: readonly string[];
  pending: string;
  disabled: boolean;
  setPending: (next: string) => void;
  add: (item: string) => void;
}

// Single-line text input whose Enter key triggers `submit` instead of submitting an outer form.
const PendingTextInput = ({
  label,
  width,
  value,
  disabled,
  onChange,
  submit,
}: {
  label: string;
  width: number;
  value: string;
  disabled: boolean;
  onChange: (next: string) => void;
  submit: () => void;
}): ReactNode => (
  <TextInput
    aria-label={label}
    size="xs"
    w={width}
    disabled={disabled}
    value={value}
    onChange={(event) => onChange(event.currentTarget.value)}
    onKeyDown={(event) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      submit();
    }}
  />
);

// Add-item input for a list setting: enum select where schema lists choices, else free-text input.
const ListAddRow = ({ keyName, choices, pending, disabled, setPending, add }: ListAddRowProps): ReactNode => {
  const label = text('ui.settings.list-item', { key: keyName });
  const submit = () => {
    const trimmed = pending.trim();
    if (trimmed === '') return;
    add(trimmed);
    setPending('');
  };
  return (
    <Group gap="xs" align="flex-end">
      {choices.length > 0 ? (
        <NativeSelect
          aria-label={label}
          size="xs"
          w={160}
          disabled={disabled}
          data={[{ value: '', label: text('ui.settings.none') }, ...choices.map((c) => ({ value: c, label: c }))]}
          value={pending}
          onChange={(event) => setPending(event.currentTarget.value)}
        />
      ) : (
        <PendingTextInput
          label={label}
          width={240}
          value={pending}
          disabled={disabled}
          onChange={setPending}
          submit={submit}
        />
      )}
      <Button size="xs" variant="default" disabled={disabled || pending.trim() === ''} onClick={submit}>
        {text('ui.settings.list-add')}
      </Button>
    </Group>
  );
};

// String list editor with removable pills and add row.
const ListControl = ({
  field,
  items,
  disabled,
  edit,
}: {
  field: SettingField;
  items: string[] | undefined;
  disabled: boolean;
  edit: (next: string[]) => void;
}): ReactNode => {
  const [pending, setPending] = useState('');
  const keyName = field.path.join('.');
  const choices = listItemChoices(field.node);
  const current = items ?? [];
  const available = choices.filter((choice) => !current.includes(choice));
  return (
    <Stack gap={6}>
      <FieldHeading keyName={keyName} description={field.node.description} />
      {current.length > 0 && (
        <Group gap="xs" wrap="wrap">
          {current.map((item, index) => (
            <Pill
              key={`${item}-${index}`}
              withRemoveButton={!disabled}
              onRemove={() => edit(current.filter((_, at) => at !== index))}
            >
              {item}
            </Pill>
          ))}
        </Group>
      )}
      <ListAddRow
        keyName={keyName}
        choices={choices.length > 0 ? available : choices}
        pending={pending}
        disabled={disabled}
        setPending={setPending}
        add={(item) => edit([...current, item])}
      />
    </Stack>
  );
};

const switchRoleMode = (
  mode: string,
  knownModels: Record<string, readonly string[]>,
  current: RoleDraft,
): RoleDraft => {
  if (mode === 'unset') return { mode: 'unset' };
  if (mode === 'grade') return { mode: 'grade', grade: current.mode === 'grade' ? current.grade : 'frontier' };
  const candidates: CandidateItem[] =
    current.mode === 'candidates' ? current.candidates : addCandidate([], DEFAULT_AGENTS, knownModels);
  return { mode: 'candidates', candidates };
};

// Candidate list + Add agent button inside a model role setting.
const RoleCandidatesField = ({
  idPrefix,
  candidates,
  knownModels,
  disabled,
  edit,
}: {
  idPrefix: string;
  candidates: readonly CandidateItem[];
  knownModels: Record<string, readonly string[]>;
  disabled: boolean;
  edit: (next: CandidateItem[]) => void;
}): ReactNode => (
  <Stack gap="xs">
    <CandidateList
      idPrefix={idPrefix}
      candidates={candidates}
      agents={DEFAULT_AGENTS}
      knownModels={knownModels}
      disabled={disabled}
      onChange={edit}
    />
    <Group>
      <Button
        size="xs"
        variant="default"
        disabled={disabled}
        onClick={() => edit(addCandidate(candidates, DEFAULT_AGENTS, knownModels))}
      >
        {text('ui.agents.add-agent')}
      </Button>
    </Group>
  </Stack>
);

// Mode and optional grade selectors for a model role setting.
const RoleModeBar = ({
  keyName,
  allowsGrade,
  role,
  knownModels,
  disabled,
  edit,
}: {
  keyName: string;
  allowsGrade: boolean;
  role: Exclude<RoleDraft, { mode: 'json' }>;
  knownModels: Record<string, readonly string[]>;
  disabled: boolean;
  edit: (next: RoleDraft) => void;
}): ReactNode => {
  const modeOptions = allowsGrade ? (['unset', 'grade', 'candidates'] as const) : (['unset', 'candidates'] as const);
  return (
    <Group gap="xs" align="flex-end" wrap="wrap">
      <NativeSelect
        aria-label={text('ui.settings.role-mode', { key: keyName })}
        size="xs"
        w={180}
        disabled={disabled}
        data={modeOptions.map((mode) => ({ value: mode, label: text('ui.settings.role-mode-option', { mode }) }))}
        value={role.mode}
        onChange={(event) => edit(switchRoleMode(event.currentTarget.value, knownModels, role))}
      />
      {role.mode === 'grade' && (
        <NativeSelect
          aria-label={text('ui.settings.role-grade', { key: keyName })}
          size="xs"
          w={140}
          disabled={disabled}
          data={MODEL_GRADES.map((grade) => ({ value: grade, label: grade }))}
          value={role.grade}
          onChange={(event) => edit({ mode: 'grade', grade: event.currentTarget.value })}
        />
      )}
    </Group>
  );
};

interface RoleControlProps {
  field: SettingField;
  role: RoleDraft;
  knownModels: Record<string, readonly string[]>;
  disabled: boolean;
  edit: (next: RoleDraft) => void;
}

// Model role editor: grade selector or the shared candidate list editor (plus JSON fallback for multi-reviewer entries).
const RoleControl = ({ field, role, knownModels, disabled, edit }: RoleControlProps): ReactNode => {
  const keyName = field.path.join('.');
  return (
    <Stack gap={6}>
      <FieldHeading keyName={keyName} description={field.node.description} />
      {role.mode !== 'json' && (
        <RoleModeBar
          keyName={keyName}
          allowsGrade={roleAllowsGrade(field.path)}
          role={role}
          knownModels={knownModels}
          disabled={disabled}
          edit={edit}
        />
      )}
      {role.mode === 'candidates' && (
        <RoleCandidatesField
          idPrefix={`setting-${keyName.replaceAll('.', '-')}`}
          candidates={role.candidates}
          knownModels={knownModels}
          disabled={disabled}
          edit={(candidates) => edit({ mode: 'candidates', candidates })}
        />
      )}
      {role.mode === 'json' && (
        <Textarea
          aria-label={keyName}
          autosize
          minRows={2}
          ff="monospace"
          disabled={disabled}
          value={role.text}
          onChange={(event) => edit({ mode: 'json', text: event.currentTarget.value })}
        />
      )}
    </Stack>
  );
};

// Text input with optional datalist suggestions for string settings.
const StringControl = ({
  field,
  value,
  disabled,
  edit,
}: {
  field: SettingField;
  value: string;
  disabled: boolean;
  edit: (next: string) => void;
}): ReactNode => {
  const keyName = field.path.join('.');
  // A secret shows masked, offers no suggestions and no saved password, goes to no spell checker, and the managers that read a skip mark (1Password, LastPass, Bitwarden) skip it; a browser may still offer to save it.
  if (field.node.writeOnly === true)
    return (
      <PasswordInput
        label={<Code fz="inherit">{keyName}</Code>}
        description={field.node.description}
        disabled={disabled}
        autoComplete="new-password"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
        value={value}
        onChange={(event) => edit(event.currentTarget.value)}
      />
    );
  const suggestions = stringSuggestions(field.node);
  const listId = `setting-list-${keyName.replaceAll('.', '-')}`;
  return (
    <>
      <TextInput
        label={<Code fz="inherit">{keyName}</Code>}
        description={field.node.description}
        disabled={disabled}
        list={suggestions.length > 0 ? listId : undefined}
        value={value}
        onChange={(event) => edit(event.currentTarget.value)}
      />
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      )}
    </>
  );
};

interface MapRowProps {
  keyName: string;
  map: MapSchema;
  entry: MapEntry;
  disabled: boolean;
  change: (text: string) => void;
  remove: () => void;
}

// One key of a map setting: the key, its value input of the map's kind, and Remove.
const MapRow = ({ keyName, map, entry, disabled, change, remove }: MapRowProps): ReactNode => {
  const label = { key: keyName, entry: entry.key };
  const number = {
    type: 'number',
    inputMode: map.value === 'integer' ? ('numeric' as const) : ('decimal' as const),
    step: map.value === 'integer' ? 1 : 'any',
    min: map.valueNode.minimum,
    max: map.valueNode.maximum,
  };
  return (
    <Group gap="xs" align="center" wrap="nowrap">
      <Code miw={80}>{entry.key}</Code>
      <TextInput
        aria-label={text('ui.settings.map-value', label)}
        size="xs"
        w={160}
        disabled={disabled}
        {...(map.value === 'string' ? {} : number)}
        value={entry.text}
        onChange={(event) => change(event.currentTarget.value)}
      />
      <Button
        size="xs"
        variant="default"
        aria-label={text('ui.settings.map-remove', label)}
        disabled={disabled}
        onClick={remove}
      >
        {text('ui.settings.remove')}
      </Button>
    </Group>
  );
};

interface MapControlProps {
  field: SettingField;
  map: MapSchema;
  entries: MapEntry[] | undefined;
  disabled: boolean;
  edit: (next: MapEntry[]) => void;
}

// Key-value rows of a map setting, and an Add row that takes only a key the pattern matches and no row holds.
const MapControl = ({ field, map, entries, disabled, edit }: MapControlProps): ReactNode => {
  const [pending, setPending] = useState('');
  const keyName = field.path.join('.');
  const current = entries ?? [];
  const fits = mapKeyFits(
    map,
    current.map(({ key }) => key),
    pending,
  );
  const add = () => {
    if (!fits) return;
    edit([...current, { key: pending, text: '' }]);
    setPending('');
  };
  return (
    <Stack gap={6}>
      <FieldHeading keyName={keyName} description={field.node.description} />
      {current.map((entry, index) => (
        <MapRow
          key={entry.key}
          keyName={keyName}
          map={map}
          entry={entry}
          disabled={disabled}
          change={(next) => edit(current.map((row, at) => (at === index ? { key: row.key, text: next } : row)))}
          remove={() => edit(current.filter((_, at) => at !== index))}
        />
      ))}
      <Group gap="xs" align="flex-end">
        <PendingTextInput
          label={text('ui.settings.map-key', { key: keyName })}
          width={160}
          value={pending}
          disabled={disabled}
          onChange={setPending}
          submit={add}
        />
        <Button size="xs" variant="default" disabled={disabled || !fits} onClick={add}>
          {text('ui.settings.list-add')}
        </Button>
      </Group>
    </Stack>
  );
};

interface ScalarControlProps {
  kind: Exclude<DraftKind, 'boolean' | 'list' | 'role'>;
  field: SettingField;
  value: string;
  disabled: boolean;
  edit: (next: string) => void;
}

// Scalar and fallback JSON controls: enum select, numeric input, text input, or JSON textarea.
const ScalarControl = ({ kind, field, value, disabled, edit }: ScalarControlProps): ReactNode => {
  if (kind === 'string') return <StringControl field={field} value={value} disabled={disabled} edit={edit} />;
  const shared = {
    label: <Code fz="inherit">{field.path.join('.')}</Code>,
    description: field.node.description,
    disabled,
  };
  if (kind === 'enum') {
    const data = [
      { value: '', label: text('ui.settings.none') },
      ...(field.node.enum ?? []).map((item) => ({
        value: JSON.stringify(item),
        label: typeof item === 'string' ? item : JSON.stringify(item),
      })),
    ];
    return <NativeSelect {...shared} data={data} value={value} onChange={(event) => edit(event.currentTarget.value)} />;
  }
  if (kind === 'json')
    return (
      <Textarea
        {...shared}
        autosize
        minRows={1}
        ff="monospace"
        value={value}
        onChange={(event) => edit(event.currentTarget.value)}
      />
    );
  return (
    <TextInput
      {...shared}
      type="number"
      inputMode={kind === 'integer' ? 'numeric' : 'decimal'}
      step={kind === 'integer' ? 1 : 'any'}
      min={field.node.minimum}
      max={field.node.maximum}
      value={value}
      onChange={(event) => edit(event.currentTarget.value)}
    />
  );
};

interface SettingControlProps {
  field: SettingField;
  draft: FieldDraft;
  knownModels: Record<string, readonly string[]>;
  disabled: boolean;
  onChange: (next: FieldDraft) => void;
}

/** Dispatches a `SettingField` to the typed control matching its schema kind. */
export const SettingControl = ({ field, draft, knownModels, disabled, onChange }: SettingControlProps): ReactNode => {
  if (draft.kind === 'boolean')
    return (
      <BooleanControl
        field={field}
        value={draft.value}
        disabled={disabled}
        edit={(value) => onChange({ kind: 'boolean', value })}
      />
    );
  if (draft.kind === 'list')
    return (
      <ListControl
        field={field}
        items={draft.items}
        disabled={disabled}
        edit={(items) => onChange({ kind: 'list', items })}
      />
    );
  if (draft.kind === 'role')
    return (
      <RoleControl
        field={field}
        role={draft.role}
        knownModels={knownModels}
        disabled={disabled}
        edit={(role) => onChange({ kind: 'role', role })}
      />
    );
  if (draft.kind === 'map')
    return (
      <MapControl
        field={field}
        map={draft.map}
        entries={draft.entries}
        disabled={disabled}
        edit={(entries) => onChange({ kind: 'map', map: draft.map, entries })}
      />
    );
  return (
    <ScalarControl
      kind={draft.kind}
      field={field}
      value={draft.text ?? ''}
      disabled={disabled}
      edit={(next) => onChange({ kind: draft.kind, text: next })}
    />
  );
};
