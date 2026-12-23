import { Stack, Text, Textarea } from '@mantine/core';
import { type ReactNode, useId, useState } from 'react';
import { type WhenKey, whenLabels, whenPatch } from './flow-draft.ts';
import type { FlowStep } from './flow-layout.ts';
import { text } from './message.ts';

const linesOf = (raw: string): string[] =>
  raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

// Labels, one per line. The text stays as typed while it names the step's labels; labels that differ came from undo or redo.
const LabelLines = ({
  label,
  hint,
  labels,
  onChange,
}: {
  label: string;
  hint: string;
  labels: string[];
  onChange: (labels: string[]) => void;
}): ReactNode => {
  const [raw, setRaw] = useState(labels.join('\n'));
  if (JSON.stringify(linesOf(raw)) !== JSON.stringify(labels)) setRaw(labels.join('\n'));
  return (
    <Textarea
      label={label}
      aria-describedby={hint}
      size="xs"
      autosize
      minRows={1}
      value={raw}
      onChange={(e) => {
        setRaw(e.currentTarget.value);
        onChange(linesOf(e.currentTarget.value));
      }}
    />
  );
};

/** The message of the labels a step's ticket must have, and of those it must lack. */
export const WHEN_LABELS = {
  has: 'ui.flows.edit.when-has',
  lacks: 'ui.flows.edit.when-lacks',
} as const satisfies Record<WhenKey, string>;

/** The labels a skill, instruction or script step's ticket must have and must lack for the step to run. */
export const WhenFields = ({
  step,
  onPatch,
}: {
  step: FlowStep;
  onPatch: (patch: Record<string, unknown>) => void;
}): ReactNode => {
  const hint = useId();
  return (
    <Stack gap={4}>
      {(['has', 'lacks'] as const).map((key) => (
        <LabelLines
          key={key}
          label={text(WHEN_LABELS[key])}
          hint={hint}
          labels={whenLabels(step, key)}
          onChange={(labels) => onPatch(whenPatch(step, key, labels))}
        />
      ))}
      <Text id={hint} size="xs" c="dimmed">
        {text('ui.flows.edit.when-hint')}
      </Text>
    </Stack>
  );
};
