import type { AgentSetup, ConfigLayer, JsonValue, ModelInEffect, ModelRole } from '@cedarloom/core';
import { Code, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

const candidateText = ({ agent, model, effort }: Record<string, unknown>): string =>
  [agent, model, effort].filter((part) => typeof part === 'string').join(' / ');

/** A `models.<role>` value, or a part of one, as one line. */
export const valueText = (value: JsonValue): string => {
  if (typeof value !== 'object' || value === null) return String(value);
  if (Array.isArray(value)) return value.map(valueText).join(', ');
  if (typeof value['command'] === 'string') return value['command'];
  if (typeof value['model'] === 'string') return candidateText(value);
  const { grade, effort } = value;
  if (typeof grade === 'string') {
    return text('ui.agents.grade-effort', { grade, effort: [effort].flat().map(String).join(' – ') });
  }
  return Object.entries(value)
    .map(([risk, entry]) => `${text('ui.agents.risk', { risk })}: ${valueText(entry)}`)
    .join('; ');
};

const modelText = ({ grade, effortTo, candidates, command }: ModelInEffect): string => {
  if (command !== null) return command;
  const named = candidates.map((candidate) => candidateText(candidate)).join(', ');
  if (grade === null) return named;
  const range = effortTo === null ? '' : ` ${text('ui.agents.effort-up-to', { effort: effortTo })}`;
  return `${grade}: ${named}${range}`;
};

const Line = ({ label, value, layer }: { label: string | null; value: string; layer: ConfigLayer }): ReactNode => (
  <Group gap="xs">
    {label !== null && (
      <Text size="sm" w={90}>
        {label}
      </Text>
    )}
    <Code>{value}</Code>
    <Text size="xs" c="dimmed">
      {text('ui.agents.layer', { layer })}
    </Text>
  </Group>
);

/** What a role runs now, per risk class where they differ, each with the layer that set it. */
export const InEffect = ({
  role,
  setup,
  fallbackLayer,
}: {
  role: ModelRole;
  setup: AgentSetup;
  fallbackLayer: ConfigLayer;
}): ReactNode => {
  if (role === 'fableFallback') {
    const { fableFallback } = setup;
    const value = fableFallback === null ? text('ui.agents.waits') : candidateText(fableFallback);
    return <Line label={null} value={value} layer={fallbackLayer} />;
  }
  return (
    <Stack gap={2}>
      {setup.inEffect
        .filter((entry) => entry.role === role)
        .flatMap(({ risk, models }) =>
          models.map((model, at) => (
            <Line
              key={`${risk}-${at}`}
              label={risk === null ? null : text('ui.agents.risk', { risk })}
              value={modelText(model)}
              layer={model.layer}
            />
          )),
        )}
    </Stack>
  );
};
