import { EFFORT_LEVELS } from '@cedarloom/core';
import { Button, Divider, Group, NativeSelect, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import {
  type FlowCatalog,
  type FlowDraft,
  GATE_KINDS,
  isRecord,
  type KnownModels,
  RISK_CLASSES,
  STEP_KINDS,
  TERMINAL_OUTCOMES,
  WRITE_ACCESS,
} from './flow-draft.ts';
import { type FlowStep, stepField, transitionsOf } from './flow-layout.ts';
import { text } from './message.ts';

interface FieldProps {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

const parseNum = (value: string): number | undefined => (value === '' ? undefined : Number(value));

const Field = ({ label, value, disabled, onChange }: FieldProps): ReactNode => (
  <TextInput
    label={label}
    size="xs"
    value={value}
    disabled={disabled}
    onChange={(e) => onChange(e.currentTarget.value)}
  />
);

const Select = ({
  label,
  value,
  options,
  disabled,
  onChange,
}: FieldProps & { options: readonly string[] }): ReactNode => {
  const list = value !== '' && !options.includes(value) ? [...options, value] : options;
  return (
    <NativeSelect
      label={label}
      size="xs"
      value={value}
      disabled={disabled}
      data={list.map((v) => ({ value: v, label: v === '' ? text('ui.settings.none') : v }))}
      onChange={(e) => onChange(e.currentTarget.value)}
    />
  );
};

const StepIdField = ({
  value,
  stepIds,
  disabled,
  onCommit,
}: {
  value: string;
  stepIds: readonly string[];
  disabled: boolean;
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
    const ok = trimmed !== '' && (trimmed === value || !stepIds.includes(trimmed));
    setInvalid(!ok);
    if (ok && trimmed !== value) onCommit(trimmed);
  };
  return (
    <TextInput
      label={text('ui.flows.edit.step-id')}
      size="xs"
      value={local}
      disabled={disabled}
      error={invalid ? text('ui.flows.edit.id-invalid') : undefined}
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

interface AgentProps {
  step: FlowStep;
  catalog: FlowCatalog | null;
  knownModels: KnownModels;
  disabled: boolean;
  onPatch: (patch: Record<string, unknown>) => void;
}

const ModelFields = ({ step, knownModels, disabled, onPatch }: Omit<AgentProps, 'catalog'>): ReactNode => {
  const agent = stepField(step, 'agent') ?? '';
  const models = ['', ...(agent === '' ? [] : (knownModels[agent] ?? []))];
  return (
    <>
      <Select
        label={text('ui.flows.edit.agent')}
        value={agent}
        options={['', ...Object.keys(knownModels)]}
        disabled={disabled}
        onChange={(v) => onPatch({ agent: v, model: '' })}
      />
      <Select
        label={text('ui.flows.edit.model')}
        value={stepField(step, 'model') ?? ''}
        options={models}
        disabled={disabled || agent === ''}
        onChange={(v) => onPatch({ model: v })}
      />
      <Select
        label={text('ui.flows.edit.effort')}
        value={stepField(step, 'effort') ?? ''}
        options={['', ...EFFORT_LEVELS]}
        disabled={disabled}
        onChange={(v) => onPatch({ effort: v })}
      />
    </>
  );
};

const AgentFields = ({ step, catalog, knownModels, disabled, onPatch }: AgentProps): ReactNode => {
  const extraSkills = catalog?.skills.map((s) => s.name).filter((n) => n !== 'workflow') ?? [];
  const skills = ['', 'workflow', ...extraSkills];
  const roles = ['', ...(catalog?.modelRoles ?? [])];
  return (
    <>
      <Select
        label={text('ui.flows.edit.skill')}
        value={stepField(step, 'skill') ?? ''}
        options={skills}
        disabled={disabled}
        onChange={(v) => onPatch({ skill: v })}
      />
      <Select
        label={text('ui.flows.edit.model-role')}
        value={stepField(step, 'modelRole') ?? ''}
        options={roles}
        disabled={disabled}
        onChange={(v) => onPatch({ modelRole: v })}
      />
      <ModelFields step={step} knownModels={knownModels} disabled={disabled} onPatch={onPatch} />
      <Textarea
        label={text('ui.flows.edit.prompt')}
        size="xs"
        minRows={2}
        value={stepField(step, 'prompt') ?? ''}
        disabled={disabled}
        onChange={(e) => onPatch({ prompt: e.currentTarget.value })}
      />
    </>
  );
};

const AddTransition = ({
  stepIds,
  onAdd,
}: {
  stepIds: readonly string[];
  onAdd: (o: string, t: string) => void;
}): ReactNode => {
  const [outcome, setOutcome] = useState('');
  const [target, setTarget] = useState(stepIds[0] ?? '');
  const selected = target === '' || stepIds.includes(target) ? target : (stepIds[0] ?? '');
  return (
    <Group gap="xs" align="flex-end">
      <TextInput
        size="xs"
        placeholder={text('ui.flows.edit.outcome-placeholder')}
        style={{ width: 92 }}
        value={outcome}
        onChange={(e) => setOutcome(e.currentTarget.value)}
        aria-label={text('ui.flows.edit.outcome')}
      />
      <NativeSelect
        size="xs"
        style={{ flex: 1 }}
        value={selected}
        data={['', ...stepIds]}
        onChange={(e) => setTarget(e.currentTarget.value)}
        aria-label={text('ui.flows.edit.target')}
      />
      <Button
        size="compact-xs"
        variant="default"
        aria-label={text('ui.flows.edit.add-transition')}
        onClick={() => {
          if (outcome.trim() !== '' && selected !== '') {
            onAdd(outcome.trim(), selected);
            setOutcome('');
          }
        }}
      >
        +
      </Button>
    </Group>
  );
};

const TransitionsEditor = ({
  step,
  stepIds,
  disabled,
  onSet,
}: {
  step: FlowStep;
  stepIds: readonly string[];
  disabled: boolean;
  onSet: (outcome: string, target: string) => void;
}): ReactNode => (
  <Stack gap="xs">
    <Text size="xs" fw={600}>
      {text('ui.flows.transitions')}
    </Text>
    {transitionsOf(step).map(([key, dest]) => (
      <Group key={key} gap="xs" align="flex-end">
        <Text size="xs" ff="monospace" style={{ minWidth: 64 }}>
          {key}
        </Text>
        <NativeSelect
          size="xs"
          style={{ flex: 1 }}
          value={dest}
          disabled={disabled}
          data={[...stepIds]}
          onChange={(e) => onSet(key, e.currentTarget.value)}
          aria-label={key}
        />
        {!disabled && (
          <Button
            size="compact-xs"
            variant="subtle"
            color="red"
            aria-label={text('ui.flows.edit.remove-transition', { outcome: key })}
            onClick={() => onSet(key, '')}
          >
            ×
          </Button>
        )}
      </Group>
    ))}
    {!disabled && <AddTransition stepIds={stepIds} onAdd={onSet} />}
  </Stack>
);

export interface InspectorProps {
  draft: FlowDraft;
  step: FlowStep | undefined;
  catalog: FlowCatalog | null;
  knownModels: KnownModels;
  hasClone: boolean;
  onPatchStep: (stepId: string, patch: Record<string, unknown>) => void;
  onSetTransition: (stepId: string, outcome: string, target: string) => void;
  onAddStep: () => void;
  onRemoveStep: (stepId: string) => void;
  onPatchMeta: (patch: { id?: string; name?: string; description?: string; entry?: string }) => void;
  onScope: (scope: 'user' | 'project') => void;
  onGate: (risk: (typeof RISK_CLASSES)[number], field: 'review' | 'fixRounds', value: number | undefined) => void;
}

const gateNumber = (draft: FlowDraft, risk: string, field: string): string => {
  const gates = draft.template['gates'];
  if (!isRecord(gates)) return '';
  const entry = gates[risk];
  if (!isRecord(entry)) return '';
  const val = entry[field];
  return typeof val === 'number' ? String(val) : '';
};

const GatesSection = ({ draft, onGate }: Pick<InspectorProps, 'draft' | 'onGate'>): ReactNode => (
  <>
    {RISK_CLASSES.map((risk) => (
      <Group key={risk} gap="xs" grow>
        <TextInput
          size="xs"
          label={text('ui.flows.edit.gate-review', { risk })}
          type="number"
          min={0}
          disabled={draft.readOnly}
          value={gateNumber(draft, risk, 'review')}
          onChange={(e) => onGate(risk, 'review', parseNum(e.currentTarget.value))}
        />
        <TextInput
          size="xs"
          label={text('ui.flows.edit.gate-fix', { risk })}
          type="number"
          min={0}
          disabled={draft.readOnly}
          value={gateNumber(draft, risk, 'fixRounds')}
          onChange={(e) => onGate(risk, 'fixRounds', parseNum(e.currentTarget.value))}
        />
      </Group>
    ))}
  </>
);

type MetaProps = Pick<InspectorProps, 'draft' | 'hasClone' | 'onPatchMeta' | 'onScope' | 'onGate'> & {
  stepIds: readonly string[];
};

const MetaSection = ({ draft, stepIds, hasClone, onPatchMeta, onScope, onGate }: MetaProps): ReactNode => {
  const { template, readOnly, scope, expect: expected } = draft;
  const lockedIdentity = readOnly || expected !== 'none';
  return (
    <Stack gap="xs">
      <Text size="xs" fw={600}>
        {text('ui.flows.edit.template')}
      </Text>
      <Field
        label={text('ui.flows.edit.template-id')}
        value={template.id}
        disabled={lockedIdentity}
        onChange={(id) => onPatchMeta({ id })}
      />
      <Field
        label={text('ui.flows.edit.name')}
        value={template.name}
        disabled={readOnly}
        onChange={(name) => onPatchMeta({ name })}
      />
      <Field
        label={text('ui.flows.edit.description')}
        value={template.description}
        disabled={readOnly}
        onChange={(description) => onPatchMeta({ description })}
      />
      <Select
        label={text('ui.flows.edit.entry')}
        value={template.entry}
        options={['', ...stepIds]}
        disabled={readOnly}
        onChange={(entry) => onPatchMeta({ entry })}
      />
      <Select
        label={text('ui.flows.edit.scope')}
        value={scope}
        options={hasClone ? ['user', 'project'] : ['user']}
        disabled={lockedIdentity}
        onChange={(v) => onScope(v === 'project' ? 'project' : 'user')}
      />
      <GatesSection draft={draft} onGate={onGate} />
    </Stack>
  );
};

const KindFields = ({ step, catalog, knownModels, disabled, onPatch }: AgentProps): ReactNode => {
  if (step.kind === 'agent')
    return (
      <AgentFields step={step} catalog={catalog} knownModels={knownModels} disabled={disabled} onPatch={onPatch} />
    );
  if (step.kind === 'script')
    return (
      <Select
        label={text('ui.flows.edit.script')}
        value={stepField(step, 'scriptId') ?? ''}
        options={['', ...(catalog?.scripts.map((s) => s.id) ?? [])]}
        disabled={disabled}
        onChange={(scriptId) => onPatch({ scriptId })}
      />
    );
  if (step.kind === 'gate')
    return (
      <Select
        label={text('ui.flows.edit.gate-kind')}
        value={stepField(step, 'gateKind') ?? ''}
        options={['', ...GATE_KINDS]}
        disabled={disabled}
        onChange={(gateKind) => onPatch({ gateKind })}
      />
    );
  if (step.kind === 'terminal')
    return (
      <Select
        label={text('ui.flows.edit.outcome')}
        value={stepField(step, 'outcome') ?? ''}
        options={['', ...TERMINAL_OUTCOMES]}
        disabled={disabled}
        onChange={(outcome) => onPatch({ outcome })}
      />
    );
  return null;
};

const StepEditor = (
  p: Pick<InspectorProps, 'draft' | 'catalog' | 'knownModels' | 'onPatchStep' | 'onSetTransition' | 'onRemoveStep'> & {
    step: FlowStep;
    stepIds: readonly string[];
  },
): ReactNode => {
  const { step, stepIds, draft } = p;
  const onPatch = (patch: Record<string, unknown>): void => p.onPatchStep(step.id, patch);
  return (
    <Stack gap="xs">
      <StepIdField value={step.id} stepIds={stepIds} disabled={draft.readOnly} onCommit={(id) => onPatch({ id })} />
      <Select
        label={text('ui.flows.edit.kind')}
        value={step.kind}
        options={STEP_KINDS}
        disabled={draft.readOnly}
        onChange={(kind) => onPatch({ kind })}
      />
      <Select
        label={text('ui.flows.edit.write-access')}
        value={step.writeAccess}
        options={WRITE_ACCESS}
        disabled={draft.readOnly}
        onChange={(writeAccess) => onPatch({ writeAccess })}
      />
      <KindFields
        step={step}
        catalog={p.catalog}
        knownModels={p.knownModels}
        disabled={draft.readOnly}
        onPatch={onPatch}
      />
      {step.kind !== 'terminal' && (
        <TransitionsEditor
          step={step}
          stepIds={stepIds}
          disabled={draft.readOnly}
          onSet={(o, t) => p.onSetTransition(step.id, o, t)}
        />
      )}
      {!draft.readOnly && stepIds.length > 1 && (
        <Button size="compact-xs" variant="subtle" color="red" onClick={() => p.onRemoveStep(step.id)}>
          {text('ui.flows.edit.remove-step')}
        </Button>
      )}
    </Stack>
  );
};

/** Right-hand inspector for editing template metadata, gates, and the selected step; builtin templates stay read-only. */
export const FlowInspector = (props: InspectorProps): ReactNode => {
  const { draft, step, onAddStep } = props;
  const stepIds = draft.template.steps.map((s) => s.id);
  return (
    // Focusable so the keyboard scrolls it when a read-only template leaves no field to tab to.
    <aside className="flows-inspector" aria-label={text('ui.flows.edit.inspector')} tabIndex={0}>
      <Stack gap="sm">
        {draft.readOnly && (
          <Text size="xs" c="dimmed">
            {text('ui.flows.edit.readonly')}
          </Text>
        )}
        <Group justify="space-between">
          <Text size="xs" fw={600}>
            {text('ui.flows.edit.step')}
          </Text>
          {!draft.readOnly && (
            <Button size="compact-xs" variant="default" onClick={onAddStep}>
              {text('ui.flows.edit.add-step')}
            </Button>
          )}
        </Group>
        {step === undefined ? (
          <Text size="xs" c="dimmed">
            {text('ui.flows.select-prompt')}
          </Text>
        ) : (
          <StepEditor {...props} step={step} stepIds={stepIds} />
        )}
        <Divider />
        <MetaSection
          draft={draft}
          stepIds={stepIds}
          hasClone={props.hasClone}
          onPatchMeta={props.onPatchMeta}
          onScope={props.onScope}
          onGate={props.onGate}
        />
      </Stack>
    </aside>
  );
};
