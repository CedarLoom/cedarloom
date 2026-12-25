import type { SettingField } from '@cedarloom/core';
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
import { type ChangeEvent, type FocusEvent, type KeyboardEvent, type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { type OffOr, valueField } from './off-or-value.ts';
import { OffOrValue } from './off-or-value.tsx';
import {
  type DraftKind,
  listItemChoices,
  type MapEntry,
  type MapSchema,
  mapKeyFits,
  stringSuggestions,
} from './setting-draft.ts';
import type { TokenDraft, TokenForms } from './token-source.ts';
import { TokenControl } from './token-source.tsx';

/**
 * The switch of a setting that is off or a value, with the draft of the value, and what changed it last: null as the scope has it. An
 * `inner` that holds no value yet is a switch turned on whose value is still to be entered.
 */
export interface OffOrDraft {
  kind: 'offOr';
  form: OffOr;
  on: boolean;
  inner: FieldDraft;
  by: 'switch' | 'value' | null;
}

/** Draft state held by one `Setting` row: the control's kind and its input; undefined is a value the scope does not set. */
export type FieldDraft =
  | { kind: 'boolean'; value: boolean | undefined }
  | { kind: 'list'; items: string[] | undefined }
  | { kind: 'map'; map: MapSchema; entries: MapEntry[] | undefined }
  | OffOrDraft
  | { kind: 'token'; forms: TokenForms; source: TokenDraft; touched: boolean }
  | { kind: 'string'; text: string | undefined }
  | { kind: 'enum' | 'integer' | 'number' | 'json'; text: string };

// Label and optional English schema description for composite controls (list and map).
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
    checked={value ?? (field.resolved ?? field.node.default) === true}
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

/** How a text field ends an entry: `leave` as the field is left or, with `entered`, on Enter; `drop` on Escape. */
export interface Ending {
  leave: (field: Element, entered: boolean) => void;
  drop: () => void;
}

const endingProps = (ending: Ending | undefined) =>
  ending && {
    // The field of a window left for another keeps the focus, and is not left.
    onBlur: (event: FocusEvent) => {
      if (document.activeElement !== event.currentTarget) ending.leave(event.currentTarget, false);
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') ending.leave(event.currentTarget, true);
      if (event.key === 'Escape') ending.drop();
    },
  };

// Text input with optional datalist suggestions for string settings.
const StringControl = ({
  field,
  value,
  disabled,
  edit,
  ending,
}: {
  field: SettingField;
  value: string;
  disabled: boolean;
  edit: (next: string) => void;
  ending: Ending | undefined;
}): ReactNode => {
  const keyName = field.path.join('.');
  const shared = {
    label: <Code fz="inherit">{keyName}</Code>,
    description: field.node.description,
    disabled,
    value,
    ...endingProps(ending),
    onChange: (event: ChangeEvent<HTMLInputElement>) => edit(event.currentTarget.value),
  };
  // A secret shows masked, offers no suggestions and no saved password, goes to no spell checker, and the managers that read a skip mark (1Password, LastPass, Bitwarden) skip it; a browser may still offer to save it.
  if (field.node.writeOnly === true)
    return (
      <PasswordInput
        {...shared}
        autoComplete="new-password"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
      />
    );
  const suggestions = stringSuggestions(field.node);
  const listId = `setting-list-${keyName.replaceAll('.', '-')}`;
  return (
    <>
      <TextInput {...shared} list={suggestions.length > 0 ? listId : undefined} />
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
  kind: Exclude<DraftKind, 'boolean' | 'list'>;
  field: SettingField;
  value: string;
  disabled: boolean;
  edit: (next: string) => void;
  ending: Ending | undefined;
}

// Scalar and fallback JSON controls: enum select, numeric input, text input, or JSON textarea.
const ScalarControl = ({ kind, field, value, disabled, edit, ending }: ScalarControlProps): ReactNode => {
  if (kind === 'string')
    return <StringControl field={field} value={value} disabled={disabled} edit={edit} ending={ending} />;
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
      {...endingProps(ending)}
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
  disabled: boolean;
  onChange: (next: FieldDraft) => void;
  /** Where a text or number saves as its field is left. */
  ending?: Ending | undefined;
}

// The control of a setting of one kind of value.
const ValueControl = ({
  field,
  draft,
  disabled,
  onChange,
  ending,
}: SettingControlProps & { draft: Exclude<FieldDraft, { kind: 'offOr' | 'token' }> }): ReactNode => {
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
      ending={ending}
    />
  );
};

/** Dispatches a `SettingField` to the typed control matching its schema kind. */
export const SettingControl = ({ field, draft, disabled, onChange, ending }: SettingControlProps): ReactNode => {
  if (draft.kind === 'offOr')
    return (
      <OffOrValue
        field={field}
        on={draft.on}
        disabled={disabled}
        flip={(on) => onChange({ ...draft, on, by: 'switch' })}
      >
        <SettingControl
          field={valueField(field, draft.form)}
          draft={draft.inner}
          disabled={disabled}
          onChange={(inner) => onChange({ ...draft, inner, by: 'value' })}
          ending={ending}
        />
      </OffOrValue>
    );
  if (draft.kind === 'token')
    return (
      <TokenControl
        label={<Code fz="inherit">{field.path.join('.')}</Code>}
        description={field.node.description}
        forms={draft.forms}
        draft={draft.source}
        disabled={disabled}
        edit={(source) => onChange({ ...draft, source, touched: true })}
      />
    );
  return <ValueControl field={field} draft={draft} disabled={disabled} onChange={onChange} ending={ending} />;
};
