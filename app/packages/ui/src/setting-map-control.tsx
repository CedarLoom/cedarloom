import { Button, Code, Group, Stack, TextInput } from '@mantine/core';
import { type ReactNode, useRef, useState } from 'react';
import { text } from './message.ts';
import type { RowChange } from './setting-cells.ts';
import { focusFirst, RemoveRow, Row, type RowsProps } from './setting-cells-control.tsx';
import { entryInputs, type MapDraft, type MapEntry, mapKeyFits, type MapSchema, newEntry } from './setting-map.ts';
import { FieldHeading, PendingTextInput } from './setting-simple-control.tsx';

interface MapRowProps {
  keyName: string;
  map: MapSchema;
  entry: MapEntry;
  focus: boolean;
  disabled: boolean;
  change: (next: MapEntry) => void;
  remove: () => void;
}

const KeyCode = ({ children }: { children: string }): ReactNode => (
  <Code miw={80} style={{ overflowWrap: 'anywhere' }}>
    {children}
  </Code>
);

// The value input of a map of numbers or strings.
const ValueInput = ({
  keyName,
  map,
  entry,
  disabled,
  change,
}: Pick<MapRowProps, 'keyName' | 'disabled'> & {
  map: Exclude<MapSchema, { value: 'row' }>;
  entry: Extract<MapEntry, { text: string }>;
  change: (text: string) => void;
}): ReactNode => {
  const number = {
    type: 'number',
    inputMode: map.value === 'integer' ? ('numeric' as const) : ('decimal' as const),
    step: map.value === 'integer' ? 1 : 'any',
    min: map.valueNode.minimum,
    max: map.valueNode.maximum,
  };
  return (
    <TextInput
      aria-label={text('ui.settings.map-value', { key: keyName, entry: entry.key })}
      size="xs"
      w={160}
      disabled={disabled}
      {...(map.value === 'string' ? {} : number)}
      value={entry.text}
      onChange={(event) => change(event.currentTarget.value)}
    />
  );
};

// One key of a map setting: the key, its value's inputs and Remove; an entry with settings of its own shows its key alone.
const MapRow = ({ keyName, map, entry, focus, disabled, change, remove }: MapRowProps): ReactNode => {
  const removeLabel = text('ui.settings.map-remove', { key: keyName, entry: entry.key });
  const shape = entryInputs(map, entry);
  if (shape !== null && 'row' in entry)
    return (
      <Row
        name={text('ui.settings.map-value', { key: keyName, entry: entry.key })}
        heading={
          <div>
            <KeyCode>{entry.key}</KeyCode>
          </div>
        }
        removeLabel={removeLabel}
        shape={shape}
        row={entry.row}
        focus={focus}
        disabled={disabled}
        edit={(row) => change({ ...entry, row })}
        remove={remove}
      />
    );
  return (
    <Group gap="xs" align="center" ref={focus ? focusFirst : undefined}>
      <KeyCode>{entry.key}</KeyCode>
      {map.value !== 'row' && 'text' in entry && (
        <ValueInput
          keyName={keyName}
          map={map}
          entry={entry}
          disabled={disabled}
          change={(next) => change({ key: entry.key, text: next })}
        />
      )}
      <RemoveRow label={removeLabel} disabled={disabled} onClick={remove} />
    </Group>
  );
};

/** Takes the key of a new row under `label`, and says what `refusal` gives for one before anything is sent. */
export const AddKey = ({
  label,
  refusal,
  disabled,
  add,
}: {
  label: string;
  refusal: (key: string) => string | null;
  disabled: boolean;
  add: (key: string) => void;
}): ReactNode => {
  const [pending, setPending] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const submit = () => {
    const key = pending.trim();
    if (key === '') return;
    // The button is off once the key is taken, so the focus waits in the input.
    input.current?.focus();
    const why = refusal(key);
    setRefused(why);
    if (why !== null) return;
    setPending('');
    add(key);
  };
  return (
    <Group gap="xs" align="flex-start">
      <PendingTextInput
        ref={input}
        label={label}
        width={240}
        value={pending}
        error={refused}
        disabled={disabled}
        onChange={(next) => {
          setPending(next);
          setRefused(null);
        }}
        submit={submit}
      />
      <Button size="xs" variant="default" disabled={disabled || pending.trim() === ''} onClick={submit}>
        {text('ui.settings.list-add')}
      </Button>
    </Group>
  );
};

/** A map setting: the key of a new row with Add, then a row per key. A new row comes last, so it moves nothing. */
export const MapControl = ({ field, draft, disabled, onChange }: RowsProps<MapDraft>): ReactNode => {
  // The key just added, whose first input takes the focus.
  const [added, setAdded] = useState<string | null>(null);
  const { map } = draft;
  const keyName = field.path.join('.');
  const entries = draft.entries ?? [];
  // A project or an account is added on Projects, which shows what that writes first.
  const watches = field.path.length === 1 && (keyName === 'owners' || keyName === 'repos');
  const taken = entries.map(({ key }) => key);
  const edit = (next: MapEntry[], change?: RowChange) => onChange({ ...draft, entries: next }, change);
  return (
    <Stack gap={6}>
      <FieldHeading keyName={keyName} description={field.node.description} headed={field.headedBy !== undefined} />
      {!watches && (
        <AddKey
          label={text('ui.settings.map-key', { key: keyName })}
          refusal={(key) =>
            mapKeyFits(map, taken, key)
              ? null
              : text('ui.settings.map-refused', { entry: key, key: keyName, taken: String(taken.includes(key)) })
          }
          disabled={disabled}
          add={(key) => {
            const entry = newEntry(map, key);
            setAdded(key);
            edit([...entries, entry], 'row' in entry && entryInputs(map, entry) === null ? 'added' : undefined);
          }}
        />
      )}
      {entries.map((entry, at) => (
        <MapRow
          key={entry.key}
          keyName={keyName}
          map={map}
          entry={entry}
          focus={entry.key === added}
          disabled={disabled}
          change={(next) => edit(entries.with(at, next))}
          remove={() => {
            setAdded(null);
            edit(entries.toSpliced(at, 1), 'removed');
          }}
        />
      ))}
    </Stack>
  );
};
