import type { JsonValue, SettingField } from '@cedarloom/core';
import { Button, Code, Group, NativeSelect, PasswordInput, Pill, Stack, Switch, Text, TextInput } from '@mantine/core';
import {
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useId,
  useRef,
  useState,
} from 'react';
import { text } from './message.ts';
import { type DraftKind, listItemChoices, type SimpleDraft, stringSuggestions } from './setting-draft.ts';

/** The setting, or the field of a row, a control enters. */
export type Entered = Pick<SettingField, 'path' | 'node' | 'resolved'> & {
  /** The heading of the setting's row, which names its control in place of a label of its own. */
  headedBy?: string | undefined;
  /** The command that sets the setting, which shows where its form has no control. */
  command?: string | undefined;
};

/** How the input of a setting is named: by its row's heading, else by the key as its label. */
export const naming = ({ path, headedBy }: Entered) =>
  headedBy === undefined ? { label: <Code fz="inherit">{path.join('.')}</Code> } : { 'aria-labelledby': headedBy };

/** Label, which can take the focus, and optional English schema description for controls of several inputs; no label under a row's heading. */
export const FieldHeading = ({
  ref,
  keyName,
  description,
  required = false,
  headed = false,
}: {
  ref?: Ref<HTMLParagraphElement>;
  keyName: string;
  description: string | undefined;
  required?: boolean;
  headed?: boolean;
}): ReactNode => (
  <>
    {!headed && (
      <Text fw={500} size="sm" ref={ref} tabIndex={ref === undefined ? undefined : -1}>
        <Code fz="inherit">{keyName}</Code>
        {required && (
          <Text span inherit c="var(--cl-danger-text)" aria-hidden>
            {' *'}
          </Text>
        )}
      </Text>
    )}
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
  field: Entered;
  value: boolean | undefined;
  disabled: boolean;
  edit: (next: boolean) => void;
}): ReactNode => (
  <Switch
    {...naming(field)}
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

/** Single-line text input whose Enter key triggers `submit` instead of submitting an outer form; `error` says why its text was refused. */
export const PendingTextInput = ({
  ref,
  label,
  width,
  value,
  error,
  disabled,
  onChange,
  submit,
}: {
  ref?: Ref<HTMLInputElement>;
  label: string;
  width: number;
  value: string;
  error?: string | null;
  disabled: boolean;
  onChange: (next: string) => void;
  submit: () => void;
}): ReactNode => (
  <TextInput
    ref={ref}
    aria-label={label}
    size="xs"
    // Narrower in a row's field than on its own.
    style={{ flex: '1 1 0', minWidth: '6rem', maxWidth: width }}
    disabled={disabled}
    value={value}
    error={error}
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

// The items of a list, each with its remove button.
const ListItems = ({
  keyName,
  items,
  disabled,
  remove,
}: {
  keyName: string;
  items: readonly string[];
  disabled: boolean;
  remove: (index: number) => void;
}): ReactNode =>
  items.length > 0 && (
    <Group gap="xs" wrap="wrap">
      {items.map((item, index) => (
        <Pill
          key={`${item}-${index}`}
          size="md"
          withRemoveButton
          removeButtonProps={{
            'aria-label': text('ui.settings.map-remove', { key: keyName, entry: item }),
            'aria-hidden': false,
            tabIndex: 0,
            'aria-disabled': disabled,
          }}
          onRemove={() => {
            if (!disabled) remove(index);
          }}
        >
          {item}
        </Pill>
      ))}
    </Group>
  );

// String list editor: the add row, then removable pills, so an added item does not move the input.
const ListControl = ({
  field,
  items,
  disabled,
  required,
  edit,
}: {
  field: Entered;
  items: string[] | undefined;
  disabled: boolean;
  required: boolean;
  edit: (next: string[]) => void;
}): ReactNode => {
  const [pending, setPending] = useState('');
  const heading = useRef<HTMLParagraphElement>(null);
  const keyName = field.path.join('.');
  const choices = listItemChoices(field.node);
  const current = items ?? [];
  const available = choices.filter((choice) => !current.includes(choice));
  const remove = (index: number) => {
    // The button goes with its item, so the focus waits at the list's name.
    const [titleId] = field.headedBy?.split(' ') ?? [];
    (titleId === undefined ? heading.current : document.getElementById(titleId))?.focus();
    edit(current.toSpliced(index, 1));
  };
  return (
    <Stack gap={6}>
      <FieldHeading
        ref={heading}
        keyName={keyName}
        description={field.node.description}
        required={required}
        headed={field.headedBy !== undefined}
      />
      <ListAddRow
        keyName={keyName}
        choices={choices.length > 0 ? available : choices}
        pending={pending}
        disabled={disabled}
        setPending={setPending}
        add={(item) => edit([...current, item])}
      />
      <ListItems keyName={keyName} items={current} disabled={disabled} remove={remove} />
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
      if (event.key === 'Enter') {
        // Else the same press answers the question it opens, whose button has the focus by then.
        event.preventDefault();
        ending.leave(event.currentTarget, true);
      }
      if (event.key === 'Escape') ending.drop();
    },
  };

// Text input with optional datalist suggestions for string settings.
const StringControl = ({
  field,
  value,
  disabled,
  required,
  edit,
  ending,
}: {
  field: Entered;
  value: string;
  disabled: boolean;
  required: boolean;
  edit: (next: string) => void;
  ending: Ending | undefined;
}): ReactNode => {
  const listId = useId();
  const shared = {
    ...naming(field),
    description: field.node.description,
    disabled,
    required,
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

interface ScalarControlProps {
  kind: Exclude<DraftKind, 'boolean' | 'list' | 'none'>;
  field: Entered;
  value: string;
  disabled: boolean;
  required: boolean;
  edit: (next: string) => void;
  ending: Ending | undefined;
}

// A choice as its word: a switch as on or off.
const choiceText = (item: JsonValue): string => {
  if (typeof item === 'boolean') return text('ui.project.switch', { on: String(item) });
  return typeof item === 'string' ? item : JSON.stringify(item);
};

// Scalar controls: enum select, numeric input or text input.
const ScalarControl = ({ kind, ...input }: ScalarControlProps): ReactNode => {
  if (kind === 'string') return <StringControl {...input} />;
  const { field, value, disabled, required, edit, ending } = input;
  const shared = {
    ...naming(field),
    description: field.node.description,
    disabled,
    required,
  };
  if (kind === 'enum') {
    const data = [
      { value: '', label: text('ui.settings.none') },
      ...(field.node.enum ?? []).map((item) => ({
        value: JSON.stringify(item),
        label: choiceText(item),
      })),
    ];
    return <NativeSelect {...shared} data={data} value={value} onChange={(event) => edit(event.currentTarget.value)} />;
  }
  return (
    <TextInput
      {...shared}
      {...endingProps(ending)}
      type="number"
      inputMode={kind === 'integer' ? 'numeric' : 'decimal'}
      step={kind === 'integer' ? 1 : 'any'}
      min={field.node.minimum}
      max={field.node.maximum}
      placeholder={typeof field.node.default === 'string' ? field.node.default : undefined}
      value={value}
      onChange={(event) => edit(event.currentTarget.value)}
    />
  );
};

interface SimpleControlProps {
  field: Entered;
  draft: SimpleDraft;
  disabled: boolean;
  onChange: (next: SimpleDraft) => void;
  /** Where a text or number saves as its field is left. */
  ending?: Ending | undefined;
  /** Whether the row it is in needs a value. */
  required?: boolean;
}

// A value whose form no control enters: its name and the command that sets it.
const NoControl = ({ path, node, headedBy, command }: Entered): ReactNode => (
  <Stack gap="xs">
    <FieldHeading keyName={path.join('.')} description={node.description} headed={headedBy !== undefined} />
    <Text size="sm">{text('ui.settings.no-control')}</Text>
    <Code block style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
      {command}
    </Code>
  </Stack>
);

/** The control of one input for a schema of one value or a list of strings; for any other, the command that sets it. */
export const SimpleControl = ({
  field,
  draft,
  disabled,
  onChange,
  ending,
  required = false,
}: SimpleControlProps): ReactNode => {
  if (draft.kind === 'none') return <NoControl {...field} />;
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
        required={required}
        edit={(items) => onChange({ kind: 'list', items })}
      />
    );
  return (
    <ScalarControl
      kind={draft.kind}
      field={field}
      value={draft.text ?? ''}
      disabled={disabled}
      required={required}
      edit={(next) => onChange({ kind: draft.kind, text: next })}
      ending={ending}
    />
  );
};
