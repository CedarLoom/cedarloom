import { NativeSelect, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';

/** The id of the step id field, which F2 and a double-click on a step focus. */
export const STEP_ID_FIELD = 'flows-step-id';

interface FieldProps {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

export const parseNum = (value: string): number | undefined => (value === '' ? undefined : Number(value));

export const Field = ({ label, value, disabled = false, onChange }: FieldProps): ReactNode => (
  <TextInput
    label={label}
    size="xs"
    value={value}
    disabled={disabled}
    onChange={(e) => onChange(e.currentTarget.value)}
  />
);

export const Select = ({
  label,
  value,
  options,
  labels = {},
  disabled = false,
  onChange,
}: FieldProps & { options: readonly string[]; labels?: Readonly<Record<string, string>> }): ReactNode => {
  const list = value !== '' && !options.includes(value) ? [...options, value] : options;
  return (
    <NativeSelect
      label={label}
      size="xs"
      value={value}
      disabled={disabled}
      data={list.map((v) => ({ value: v, label: v === '' ? text('ui.settings.none') : (labels[v] ?? v) }))}
      onChange={(e) => onChange(e.currentTarget.value)}
    />
  );
};

// An id that is set when the field is left or Enter is pressed: an empty or taken id stays out of the draft.
export const IdField = ({
  id,
  label,
  invalidLabel,
  value,
  taken,
  onCommit,
}: {
  id?: string;
  label: string;
  invalidLabel: string;
  value: string;
  taken: readonly string[];
  onCommit: (nextId: string) => void;
}): ReactNode => {
  const [local, setLocal] = useState(value);
  const [synced, setSynced] = useState(value);
  const [invalid, setInvalid] = useState(false);
  if (value !== synced) {
    setSynced(value);
    setLocal(value);
    setInvalid(false);
  }
  const commit = (): void => {
    const trimmed = local.trim();
    const ok = trimmed !== '' && (trimmed === value || !taken.includes(trimmed));
    setInvalid(!ok);
    if (ok && trimmed !== value) onCommit(trimmed);
  };
  return (
    <TextInput
      id={id}
      label={label}
      size="xs"
      value={local}
      error={invalid ? invalidLabel : undefined}
      onChange={(e) => {
        setLocal(e.currentTarget.value);
        if (invalid) setInvalid(false);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
};
