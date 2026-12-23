import { EFFORT_LEVELS, removeCandidate, reorderCandidates, takesEffort } from '@cedarloom/core';
import { Button, Group, NativeSelect, Stack, Text, TextInput } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** One model role candidate in preference order. */
export interface CandidateItem {
  agent: string;
  model: string;
  effort: string | null;
}

const effortOptions = (current: string | null) => {
  const known: readonly string[] = EFFORT_LEVELS;
  const extra = current !== null && !known.includes(current) ? [{ value: current, label: current }] : [];
  return [
    { value: '', label: text('ui.settings.none') },
    ...EFFORT_LEVELS.map((level) => ({ value: level, label: level })),
    ...extra,
  ];
};

/** The effort of a candidate or a grade: none, the known levels and the current one where it is another. */
export const EffortSelect = ({
  value,
  disabled,
  change,
}: {
  value: string | null;
  disabled: boolean;
  change: (effort: string | null) => void;
}): ReactNode => (
  <NativeSelect
    label={text('ui.agents.effort')}
    size="xs"
    w={115}
    disabled={disabled}
    data={effortOptions(value)}
    value={value ?? ''}
    onChange={(event) => change(event.currentTarget.value || null)}
  />
);

// Reorder and remove buttons for one candidate row.
const OrderButtons = ({
  index,
  total,
  disabled,
  move,
  remove,
}: {
  index: number;
  total: number;
  disabled: boolean;
  move: (to: number) => void;
  remove: () => void;
}): ReactNode => (
  <Group gap={4}>
    <Button
      size="xs"
      variant="default"
      disabled={disabled || index === 0}
      aria-label={`${text('ui.agents.move-up')} ${index + 1}`}
      onClick={() => move(index - 1)}
    >
      {text('ui.agents.move-up')}
    </Button>
    <Button
      size="xs"
      variant="default"
      disabled={disabled || index === total - 1}
      aria-label={`${text('ui.agents.move-down')} ${index + 1}`}
      onClick={() => move(index + 1)}
    >
      {text('ui.agents.move-down')}
    </Button>
    <Button
      size="xs"
      variant="default"
      disabled={disabled || total <= 1}
      aria-label={`${text('ui.agents.remove-agent')} ${index + 1}`}
      onClick={remove}
    >
      {text('ui.agents.remove-agent')}
    </Button>
  </Group>
);

// Free-text model input with optional CLI-known datalist suggestions.
const ModelInput = ({
  listId,
  models,
  value,
  disabled,
  change,
}: {
  listId: string;
  models: readonly string[];
  value: string;
  disabled: boolean;
  change: (model: string) => void;
}): ReactNode => (
  <>
    <TextInput
      label={text('ui.agents.model')}
      size="xs"
      w={220}
      list={models.length > 0 ? listId : undefined}
      disabled={disabled}
      value={value}
      onChange={(event) => change(event.currentTarget.value)}
    />
    {models.length > 0 && (
      <datalist id={listId}>
        {models.map((model) => (
          <option key={model} value={model} />
        ))}
      </datalist>
    )}
  </>
);

// Switches a candidate's agent and fills a known default model when the old model is not known for the new agent.
const switchedAgent = (
  candidate: CandidateItem,
  nextAgent: string,
  knownModels: Record<string, readonly string[]>,
): CandidateItem => {
  const nextModels = knownModels[nextAgent] ?? [];
  const model =
    nextModels.length > 0 && !nextModels.includes(candidate.model) ? (nextModels[0] ?? '') : candidate.model;
  return { agent: nextAgent, model, effort: takesEffort(nextAgent) ? candidate.effort : null };
};

interface CandidateRowProps {
  idPrefix: string;
  index: number;
  total: number;
  candidate: CandidateItem;
  agents: readonly string[];
  knownModels: Record<string, readonly string[]>;
  disabled: boolean;
  update: (next: CandidateItem) => void;
  move: (to: number) => void;
  remove: () => void;
  /** The only candidate the value takes: no position and no order buttons. */
  only: boolean;
}

// Candidate row: position, agent select, model input, effort select and order controls.
const CandidateRow = ({
  idPrefix,
  index,
  total,
  candidate,
  agents,
  knownModels,
  disabled,
  update,
  move,
  remove,
  only,
}: CandidateRowProps): ReactNode => {
  const agentOptions = agents.includes(candidate.agent) ? agents : [...agents, candidate.agent];
  return (
    <Group gap="xs" align="flex-end" wrap="wrap">
      {!only && (
        <Text size="sm" c="dimmed" pb={6} w={24}>
          {`${index + 1}.`}
        </Text>
      )}
      <NativeSelect
        label={text('ui.agents.agent')}
        size="xs"
        w={130}
        disabled={disabled}
        data={agentOptions.map((option) => ({ value: option, label: option }))}
        value={candidate.agent}
        onChange={(event) => update(switchedAgent(candidate, event.currentTarget.value, knownModels))}
      />
      <ModelInput
        listId={`${idPrefix}-models-${index}`}
        models={knownModels[candidate.agent] ?? []}
        value={candidate.model}
        disabled={disabled}
        change={(model) => update({ ...candidate, model })}
      />
      <EffortSelect
        disabled={disabled}
        value={candidate.effort}
        change={(effort) => update({ ...candidate, effort })}
      />
      {!only && <OrderButtons index={index} total={total} disabled={disabled} move={move} remove={remove} />}
    </Group>
  );
};

interface CandidateListProps {
  idPrefix: string;
  candidates: readonly CandidateItem[];
  agents: readonly string[];
  knownModels: Record<string, readonly string[]>;
  disabled: boolean;
  onChange: (next: CandidateItem[]) => void;
  only?: boolean;
}

/** Ordered list of editable model role candidates with agent, model, effort and reorder/remove controls. */
export const CandidateList = ({
  idPrefix,
  candidates,
  agents,
  knownModels,
  disabled,
  onChange,
  only = false,
}: CandidateListProps): ReactNode => (
  <Stack gap="xs">
    {candidates.map((candidate, index) => (
      <CandidateRow
        key={index}
        idPrefix={idPrefix}
        index={index}
        total={candidates.length}
        candidate={candidate}
        agents={agents}
        knownModels={knownModels}
        disabled={disabled}
        only={only}
        update={(next) => onChange(candidates.map((one, at) => (at === index ? next : one)))}
        move={(to) => onChange(reorderCandidates(candidates, index, to))}
        remove={() => onChange(removeCandidate(candidates, index))}
      />
    ))}
  </Stack>
);
