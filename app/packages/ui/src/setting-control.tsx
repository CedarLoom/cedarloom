import { addCandidate, type JsonValue, type SettingField } from '@cedarloom/core';
import { Button, Code, Group, NativeSelect, Pill, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { type CandidateItem, CandidateList } from './role-candidates.tsx';
import {
  type DraftKind,
  listItemChoices,
  MODEL_GRADES,
  type RoleDraft,
  roleAllowsGrade,
  stringSuggestions,
} from './setting-draft.ts';

/** Draft state held by one `Setting` row, matching its `DraftKind`. */
export type FieldDraft =
  | { kind: 'boolean'; value: boolean | undefined }
  | { kind: 'list'; items: string[] | undefined }
  | { kind: 'role'; role: RoleDraft }
  | { kind: 'enum' | 'integer' | 'number' | 'string' | 'json'; text: string };

const DEFAULT_AGENTS = ['claude', 'codex', 'antigravity', 'opencode'] as const;

const isRecord = (value: JsonValue | undefined): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const modelsInGradeTable = (table: JsonValue): string[] => {
  if (!isRecord(table)) return [];
  const models = Object.values(table).flatMap((entry) =>
    isRecord(entry) && typeof entry['model'] === 'string' ? [entry['model']] : [],
  );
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
        <TextInput
          aria-label={label}
          size="xs"
          w={240}
          disabled={disabled}
          value={pending}
          onChange={(event) => setPending(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            submit();
          }}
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
  return (
    <ScalarControl
      kind={draft.kind}
      field={field}
      value={draft.text}
      disabled={disabled}
      edit={(next) => onChange({ kind: draft.kind, text: next })}
    />
  );
};
