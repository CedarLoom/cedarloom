import { EFFORT_LEVELS } from '@cedarloom/core';
import { ActionIcon, Button, Group, NativeSelect, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { ArrowRight, Copy } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import {
  type FlowCatalog,
  type FlowDraft,
  type FlowShowResult,
  GATE_KINDS,
  isRecord,
  type KnownModels,
  LIST_BOUNDS,
  MERGE_STRATEGIES,
  newBranch,
  patchItem,
  RISK_CLASSES,
  STEP_KINDS,
  TERMINAL_OUTCOMES,
  WRITE_ACCESS,
} from './flow-draft.ts';
import { checksForStep, type FlowRun, type FlowStep, stepField, transitionsOf } from './flow-layout.ts';
import { ExtensionChecks } from './flow-panels.tsx';
import { Failed, refusalText } from './load.tsx';
import { text } from './message.ts';
import type { MessagePlaceholders } from './messages/catalog.ts';

/** The id of the step id field, which F2 and a double-click on a step focus. */
export const STEP_ID_FIELD = 'flows-step-id';

interface FieldProps {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

const parseNum = (value: string): number | undefined => (value === '' ? undefined : Number(value));

const Field = ({ label, value, disabled = false, onChange }: FieldProps): ReactNode => (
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
  disabled = false,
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

// An id that is set when the field is left or Enter is pressed: an empty or taken id stays out of the draft.
const IdField = ({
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

interface KindProps {
  step: FlowStep;
  catalog: FlowCatalog | null;
  knownModels: KnownModels;
  /** The draft's fanOut steps, which a merge step can merge. */
  fanOuts: readonly string[];
  onPatch: (patch: Record<string, unknown>) => void;
}

const ModelFields = ({
  step,
  knownModels,
  onPatch,
}: {
  step: Readonly<Record<string, unknown>>;
  knownModels: KnownModels;
  onPatch: (patch: Record<string, unknown>) => void;
}): ReactNode => {
  const agent = stepField(step, 'agent') ?? '';
  return (
    <>
      <Select
        label={text('ui.flows.edit.agent')}
        value={agent}
        options={['', ...Object.keys(knownModels)]}
        onChange={(v) => onPatch({ agent: v, model: '' })}
      />
      {agent !== '' && (
        <Select
          label={text('ui.flows.edit.model')}
          value={stepField(step, 'model') ?? ''}
          options={['', ...(knownModels[agent] ?? [])]}
          onChange={(v) => onPatch({ model: v })}
        />
      )}
      <Select
        label={text('ui.flows.edit.effort')}
        value={stepField(step, 'effort') ?? ''}
        options={['', ...EFFORT_LEVELS]}
        onChange={(v) => onPatch({ effort: v })}
      />
    </>
  );
};

const SkillField = ({ step, catalog, onPatch }: Pick<KindProps, 'step' | 'catalog' | 'onPatch'>): ReactNode => (
  <Select
    label={text('ui.flows.edit.skill')}
    value={stepField(step, 'skill') ?? ''}
    // A skill step names its skill; a fanOut or merge step may leave it to the default.
    options={[
      ...(step.kind === 'skill' ? [] : ['']),
      'workflow',
      ...(catalog?.skills.map((s) => s.name).filter((n) => n !== 'workflow') ?? []),
    ]}
    onChange={(v) => onPatch({ skill: v })}
  />
);

const TextField = ({ step, onPatch }: Pick<KindProps, 'step' | 'onPatch'>): ReactNode => (
  <Textarea
    label={text('ui.flows.edit.text')}
    size="xs"
    minRows={2}
    value={stepField(step, 'text') ?? ''}
    onChange={(e) => onPatch({ text: e.currentTarget.value })}
  />
);

// What a skill, instruction or merge step runs on: a model role of the catalog, and its own agent, model and effort, which win over it.
const RunsOnFields = (p: KindProps): ReactNode => (
  <>
    <Select
      label={text('ui.flows.edit.model-role')}
      value={stepField(p.step, 'modelRole') ?? ''}
      options={['', ...(p.catalog?.modelRoles ?? [])]}
      onChange={(v) => p.onPatch({ modelRole: v })}
    />
    <ModelFields step={p.step} knownModels={p.knownModels} onPatch={p.onPatch} />
  </>
);

const SkillFields = (p: KindProps): ReactNode => (
  <>
    <SkillField {...p} />
    <RunsOnFields {...p} />
    <TextField {...p} />
  </>
);

const InstructionFields = (p: KindProps): ReactNode => (
  <>
    <RunsOnFields {...p} />
    <TextField {...p} />
  </>
);

const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

// A list the format bounds (a parallel step's branches, a fanOut step's targets): one fieldset per item, removable
// above the minimum, and an add button below the maximum.
const ListFields = ({
  legend,
  items,
  addLabel,
  removeLabel,
  item,
  onChange,
  newItem,
}: {
  legend: string;
  items: readonly Record<string, unknown>[];
  addLabel: string;
  removeLabel: (n: number) => string;
  item: (entry: Record<string, unknown>, index: number) => ReactNode;
  onChange: (next: Record<string, unknown>[]) => void;
  newItem: () => Record<string, unknown>;
}): ReactNode => (
  <fieldset className="flows-fields">
    <legend>{legend}</legend>
    {items.map((entry, index) => (
      <div className="flows-fields-item" key={index}>
        {item(entry, index)}
        {items.length > LIST_BOUNDS.min && (
          <Button
            size="compact-xs"
            variant="subtle"
            color="red"
            onClick={() => onChange(items.filter((_, i) => i !== index))}
          >
            {removeLabel(index + 1)}
          </Button>
        )}
      </div>
    ))}
    {items.length < LIST_BOUNDS.max && (
      <Button size="compact-xs" variant="subtle" onClick={() => onChange([...items, newItem()])}>
        {addLabel}
      </Button>
    )}
  </fieldset>
);

const FanOutFields = (p: KindProps): ReactNode => {
  const targets = records(p.step['targets']);
  const onTargets = (next: Record<string, unknown>[]): void => p.onPatch({ targets: next });
  return (
    <>
      <SkillField {...p} />
      <ListFields
        legend={text('ui.flows.edit.targets')}
        items={targets}
        addLabel={text('ui.flows.edit.add-target')}
        removeLabel={(n) => text('ui.flows.edit.remove-target', { n })}
        onChange={onTargets}
        newItem={() => ({})}
        item={(target, index) => (
          <fieldset className="flows-fields">
            <legend>{text('ui.flows.edit.fan-target', { n: index + 1 })}</legend>
            <ModelFields
              step={target}
              knownModels={p.knownModels}
              onPatch={(patch) => onTargets(patchItem(targets, index, patch))}
            />
          </fieldset>
        )}
      />
      <TextField {...p} />
    </>
  );
};

const BranchFields = ({
  branch,
  index,
  taken,
  onPatch,
}: {
  branch: Record<string, unknown>;
  index: number;
  taken: readonly string[];
  onPatch: (patch: Record<string, unknown>) => void;
}): ReactNode => {
  const steps = records(branch['steps']).flatMap((s) => stepField(s, 'id') ?? []);
  return (
    <fieldset className="flows-fields">
      <legend>{text('ui.flows.edit.branch', { n: index + 1 })}</legend>
      <IdField
        label={text('ui.flows.edit.branch-id')}
        invalidLabel={text('ui.flows.edit.branch-id-invalid')}
        value={stepField(branch, 'id') ?? ''}
        taken={taken}
        onCommit={(id) => onPatch({ id })}
      />
      <Select
        label={text('ui.flows.edit.branch-entry')}
        value={stepField(branch, 'entry') ?? ''}
        options={['', ...steps]}
        onChange={(entry) => onPatch({ entry })}
      />
      <Text size="xs" c="dimmed">
        {text('ui.flows.edit.branch-steps', { count: steps.length })}
      </Text>
    </fieldset>
  );
};

const ParallelFields = (p: KindProps): ReactNode => {
  const branches = records(p.step['branches']);
  const onBranches = (next: Record<string, unknown>[]): void => p.onPatch({ branches: next });
  return (
    <ListFields
      legend={text('ui.flows.edit.branches')}
      items={branches}
      addLabel={text('ui.flows.edit.add-branch')}
      removeLabel={(n) => text('ui.flows.edit.remove-branch', { n })}
      onChange={onBranches}
      newItem={() => newBranch(branches)}
      item={(branch, index) => (
        <BranchFields
          branch={branch}
          index={index}
          taken={branches.flatMap((b) => stepField(b, 'id') ?? [])}
          onPatch={(patch) => onBranches(patchItem(branches, index, patch))}
        />
      )}
    />
  );
};

const MergeFields = (p: KindProps): ReactNode => (
  <>
    <Select
      label={text('ui.flows.edit.merge-from')}
      value={stepField(p.step, 'from') ?? ''}
      options={['', ...p.fanOuts]}
      onChange={(from) => p.onPatch({ from })}
    />
    <Select
      label={text('ui.flows.edit.strategy')}
      value={stepField(p.step, 'strategy') ?? ''}
      options={['', ...MERGE_STRATEGIES]}
      onChange={(strategy) => p.onPatch({ strategy })}
    />
    <SkillField {...p} />
    <RunsOnFields {...p} />
    <TextField {...p} />
  </>
);

const KIND_FIELDS: Record<string, (p: KindProps) => ReactNode> = {
  skill: SkillFields,
  instruction: InstructionFields,
  parallel: ParallelFields,
  fanOut: FanOutFields,
  merge: MergeFields,
};

// The single field a script, gate or end step adds to the fields every step has.
const ONE_FIELD: Record<
  string,
  { key: string; label: keyof MessagePlaceholders; options: (c: FlowCatalog | null) => readonly string[] }
> = {
  script: { key: 'script', label: 'ui.flows.edit.script', options: (c) => c?.scripts.map((s) => s.id) ?? [] },
  gate: { key: 'gateKind', label: 'ui.flows.edit.gate-kind', options: () => GATE_KINDS },
  end: { key: 'outcome', label: 'ui.flows.edit.outcome', options: () => TERMINAL_OUTCOMES },
};

const KindFields = (p: KindProps): ReactNode => {
  const Fields = KIND_FIELDS[p.step.kind];
  if (Fields !== undefined) return <Fields {...p} />;
  const one = ONE_FIELD[p.step.kind];
  if (one === undefined) return null;
  return (
    <Select
      label={text(one.label)}
      value={stepField(p.step, one.key) ?? ''}
      options={['', ...one.options(p.catalog)]}
      onChange={(value) => p.onPatch({ [one.key]: value })}
    />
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
    <Group gap="xs" align="flex-end" wrap="nowrap">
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

const GoTo = ({ target, onPick }: { target: string; onPick: (id: string) => void }): ReactNode => (
  <ActionIcon
    size="sm"
    variant="subtle"
    aria-label={text('ui.flows.panel.go-to', { id: target })}
    onClick={() => onPick(target)}
  >
    <ArrowRight size={14} />
  </ActionIcon>
);

const TransitionsEditor = ({
  step,
  stepIds,
  onSet,
  onPick,
}: {
  step: FlowStep;
  stepIds: readonly string[];
  onSet: (outcome: string, target: string) => void;
  onPick: (id: string) => void;
}): ReactNode => (
  <Stack gap="xs">
    <Text size="xs" fw={600}>
      {text('ui.flows.transitions')}
    </Text>
    {transitionsOf(step).map(([key, dest]) => (
      <Group key={key} gap="xs" align="center" wrap="nowrap">
        <Text size="xs" ff="monospace" style={{ minWidth: 64 }}>
          {key}
        </Text>
        <NativeSelect
          size="xs"
          style={{ flex: 1 }}
          value={dest}
          data={[...stepIds]}
          onChange={(e) => onSet(key, e.currentTarget.value)}
          aria-label={key}
        />
        <GoTo target={dest} onPick={onPick} />
        <Button
          size="compact-xs"
          variant="subtle"
          color="red"
          aria-label={text('ui.flows.edit.remove-transition', { outcome: key })}
          onClick={() => onSet(key, '')}
        >
          ×
        </Button>
      </Group>
    ))}
    <AddTransition stepIds={stepIds} onAdd={onSet} />
  </Stack>
);

const gateNumber = (template: FlowDraft['template'], risk: string, field: string): string => {
  const gates = template['gates'];
  if (!isRecord(gates)) return '';
  const entry = gates[risk];
  if (!isRecord(entry)) return '';
  const val = entry[field];
  return typeof val === 'number' ? String(val) : '';
};

export interface InspectorProps {
  draft: FlowDraft;
  step: FlowStep | undefined;
  shown: FlowShowResult | null;
  runs: readonly FlowRun[];
  catalog: FlowCatalog | null;
  knownModels: KnownModels;
  hasClone: boolean;
  error: string | undefined;
  onPick: (stepId: string) => void;
  onDuplicate: () => void;
  onPatchStep: (stepId: string, patch: Record<string, unknown>) => void;
  onSetTransition: (stepId: string, outcome: string, target: string) => void;
  onRemoveStep: (stepId: string) => void;
  onPatchMeta: (patch: { id?: string; name?: string; description?: string; entry?: string }) => void;
  onScope: (scope: 'user' | 'project') => void;
  onGate: (risk: (typeof RISK_CLASSES)[number], field: 'review' | 'fixRounds', value: number | undefined) => void;
}

const GatesFields = ({ draft, onGate }: Pick<InspectorProps, 'draft' | 'onGate'>): ReactNode =>
  RISK_CLASSES.map((risk) => (
    <Group key={risk} gap="xs" grow>
      {(['review', 'fixRounds'] as const).map((field) => (
        <TextInput
          key={field}
          size="xs"
          label={text(field === 'review' ? 'ui.flows.edit.gate-review' : 'ui.flows.edit.gate-fix', { risk })}
          type="number"
          min={0}
          value={gateNumber(draft.template, risk, field)}
          onChange={(e) => onGate(risk, field, parseNum(e.currentTarget.value))}
        />
      ))}
    </Group>
  ));

const SettingsEdit = (p: InspectorProps): ReactNode => {
  const { template, scope, expect: expected } = p.draft;
  const stepIds = template.steps.map((s) => s.id);
  const lockedIdentity = expected !== 'none';
  return (
    <>
      <Field
        label={text('ui.flows.edit.template-id')}
        value={template.id}
        disabled={lockedIdentity}
        onChange={(id) => p.onPatchMeta({ id })}
      />
      <Field label={text('ui.flows.edit.name')} value={template.name} onChange={(name) => p.onPatchMeta({ name })} />
      <Field
        label={text('ui.flows.edit.description')}
        value={template.description}
        onChange={(description) => p.onPatchMeta({ description })}
      />
      <Select
        label={text('ui.flows.edit.entry')}
        value={template.entry}
        options={['', ...stepIds]}
        onChange={(entry) => p.onPatchMeta({ entry })}
      />
      <Select
        label={text('ui.flows.edit.scope')}
        value={scope}
        options={p.hasClone ? ['user', 'project'] : ['user']}
        disabled={lockedIdentity}
        onChange={(v) => p.onScope(v === 'project' ? 'project' : 'user')}
      />
      <GatesFields draft={p.draft} onGate={p.onGate} />
    </>
  );
};

// One label and value of a read view; a value that names a step selects that step.
const Row = ({ label, value, onPick }: { label: string; value: string; onPick?: () => void }): ReactNode => (
  <div className="flows-panel-row">
    <dt>{label}</dt>
    <dd>
      {onPick === undefined ? (
        value
      ) : (
        <Button size="compact-xs" variant="subtle" onClick={onPick}>
          {value}
        </Button>
      )}
    </dd>
  </div>
);

const gateRows = (template: FlowDraft['template']): [string, string][] =>
  RISK_CLASSES.flatMap((risk) =>
    (['review', 'fixRounds'] as const).flatMap((field): [string, string][] => {
      const value = gateNumber(template, risk, field);
      const label = text(field === 'review' ? 'ui.flows.edit.gate-review' : 'ui.flows.edit.gate-fix', { risk });
      return value === '' ? [] : [[label, value]];
    }),
  );

const SettingsRead = ({ draft, shown, onPick }: Pick<InspectorProps, 'draft' | 'shown' | 'onPick'>): ReactNode => {
  const { template } = draft;
  return (
    <dl className="flows-panel-rows">
      <Row label={text('ui.flows.edit.name')} value={template.name} />
      <Row label={text('ui.flows.edit.template-id')} value={shown?.id ?? template.id} />
      <Row label={text('ui.flows.edit.description')} value={template.description} />
      <Row label={text('ui.flows.edit.scope')} value={text('ui.flows.layer', { layer: shown?.layer ?? draft.scope })} />
      <Row label={text('ui.flows.edit.entry')} value={template.entry} onPick={() => onPick(template.entry)} />
      {gateRows(template).map(([label, value]) => (
        <Row key={label} label={label} value={value} />
      ))}
    </dl>
  );
};

const READ_KEYS = [
  'role',
  'modelRole',
  'agent',
  'model',
  'effort',
  'skill',
  'text',
  'file',
  'script',
  'run',
  'exits',
  'gateKind',
  'outcome',
];

// A step field as a read row shows it: text as it is, a command's words joined, an exit code map as code → transition.
const readValue = (step: FlowStep, key: string): string | undefined => {
  const value = step[key];
  if (Array.isArray(value)) return value.filter((w): w is string => typeof w === 'string').join(' ') || undefined;
  if (value !== null && typeof value === 'object') {
    return (
      Object.entries(value)
        .map(([code, to]) => `${code} → ${String(to)}`)
        .join(', ') || undefined
    );
  }
  return stepField(step, key);
};

// The skill file a step resolves to, or the instruction file it names, as `cedarloom flow resolve` reads them.
const ResolvedRows = ({ shown, step }: { shown: InspectorProps['shown']; step: FlowStep }): ReactNode => {
  const resolved = shown?.resolvedSteps?.find((r) => r.step === step.id);
  const instruction = shown?.resolvedInstructions?.find((r) => r.step === step.id);
  let row: { label: string; value: string } | null = null;
  if (resolved !== undefined) {
    row = {
      label: text('ui.flows.resolved-skill'),
      value: `${resolved.skill} (${resolved.layer}) · ${resolved.sha256.slice(0, 12)}`,
    };
  } else if (instruction !== undefined) {
    const value = `${instruction.file} (${instruction.layer}) · ${instruction.sha256.slice(0, 12)}`;
    row = { label: text('ui.flows.resolved-instruction'), value };
  }
  if (row === null) return null;
  return (
    <dl className="flows-panel-rows">
      <Row label={row.label} value={row.value} />
    </dl>
  );
};

// What the step resolves to and runs, shown for every template.
const StepFacts = (p: InspectorProps & { step: FlowStep }): ReactNode => {
  return (
    <>
      <ResolvedRows shown={p.shown} step={p.step} />
      {p.shown?.resolveError != null && <Failed message={refusalText(p.shown.resolveError)} focus={false} />}
      {p.runs.length > 0 && (
        <dl className="flows-panel-rows" aria-label={text('ui.flows.active-runs')}>
          {p.runs.map((run) => (
            <Row
              key={run.runId}
              label={`${run.repo ?? text('ui.flows.local')}${run.pr === null ? '' : `#${String(run.pr)}`}`}
              value={run.runId}
            />
          ))}
        </dl>
      )}
      <ExtensionChecks checks={checksForStep(p.shown?.extensionChecks ?? [], p.step)} />
    </>
  );
};

const StepRead = (p: InspectorProps & { step: FlowStep }): ReactNode => {
  const { step } = p;
  return (
    <>
      <dl className="flows-panel-rows">
        <Row label={text('ui.flows.edit.write-access')} value={step.writeAccess} />
        {READ_KEYS.flatMap((key) => {
          const value = readValue(step, key);
          return value === undefined ? [] : [<Row key={key} label={key} value={value} />];
        })}
      </dl>
      {transitionsOf(step).length > 0 && (
        <dl className="flows-panel-rows" aria-label={text('ui.flows.transitions')}>
          {transitionsOf(step).map(([outcome, target]) => (
            <Row key={outcome} label={outcome} value={target} onPick={() => p.onPick(target)} />
          ))}
        </dl>
      )}
      <StepFacts {...p} />
    </>
  );
};

// Gate and end steps are always read-only and a parallel step's write access follows its branches, so only the
// other kinds offer write access.
const FIXED_ACCESS = new Set(['gate', 'end', 'parallel']);

const RemoveStep = ({ onRemove }: { onRemove: () => void }): ReactNode => (
  <Button size="compact-xs" variant="subtle" color="red" onClick={onRemove}>
    {text('ui.flows.edit.remove-step')}
  </Button>
);

const StepEdit = (p: InspectorProps & { step: FlowStep }): ReactNode => {
  const { step } = p;
  const stepIds = p.draft.template.steps.map((s) => s.id);
  const onPatch = (patch: Record<string, unknown>): void => p.onPatchStep(step.id, patch);
  return (
    <>
      <IdField
        id={STEP_ID_FIELD}
        label={text('ui.flows.edit.step-id')}
        invalidLabel={text('ui.flows.edit.id-invalid')}
        value={step.id}
        taken={stepIds}
        onCommit={(id) => onPatch({ id })}
      />
      <Select
        label={text('ui.flows.edit.kind')}
        value={step.kind}
        options={STEP_KINDS}
        onChange={(kind) => onPatch({ kind })}
      />
      {!FIXED_ACCESS.has(step.kind) && (
        <Select
          label={text('ui.flows.edit.write-access')}
          value={step.writeAccess}
          options={WRITE_ACCESS}
          onChange={(writeAccess) => onPatch({ writeAccess })}
        />
      )}
      <KindFields
        step={step}
        catalog={p.catalog}
        knownModels={p.knownModels}
        fanOuts={p.draft.template.steps.filter((s) => s.kind === 'fanOut').map((s) => s.id)}
        onPatch={onPatch}
      />
      {step.kind !== 'end' && (
        <TransitionsEditor
          step={step}
          stepIds={stepIds}
          onSet={(o, t) => p.onSetTransition(step.id, o, t)}
          onPick={p.onPick}
        />
      )}
      {stepIds.length > 1 && <RemoveStep onRemove={() => p.onRemoveStep(step.id)} />}
      <StepFacts {...p} />
    </>
  );
};

const PanelHead = ({ title, kind }: { title: string; kind: string | undefined }): ReactNode => (
  <Group justify="space-between" gap="xs" wrap="nowrap">
    <Text fw={600} truncate>
      {title}
    </Text>
    {kind !== undefined && (
      <span className="badge" data-tone="neutral">
        {kind}
      </span>
    )}
  </Group>
);

const ReadOnlyNote = ({ onDuplicate }: { onDuplicate: () => void }): ReactNode => (
  <Stack gap={6}>
    <Text size="xs" c="dimmed">
      {text('ui.flows.edit.readonly')}
    </Text>
    <Button size="compact-sm" leftSection={<Copy size={14} />} onClick={onDuplicate}>
      {text('ui.flows.panel.duplicate')}
    </Button>
  </Stack>
);

const PanelBody = (p: InspectorProps): ReactNode => {
  const { step, draft } = p;
  if (step === undefined) return draft.readOnly ? <SettingsRead {...p} /> : <SettingsEdit {...p} />;
  return draft.readOnly ? <StepRead {...p} step={step} /> : <StepEdit {...p} step={step} />;
};

/**
 * The panel beside the canvas: the selected step, or the flow settings when no step is selected. A built-in template
 * shows them to read, with Duplicate to edit; an editable draft shows only the fields of the step's kind.
 */
export const FlowInspector = (p: InspectorProps): ReactNode => (
  // Focusable so the keyboard scrolls it when a read-only template leaves no field to tab to.
  <aside className="flows-inspector" aria-label={text('ui.flows.edit.inspector')} tabIndex={0}>
    <Stack gap="sm">
      {p.draft.readOnly && <ReadOnlyNote onDuplicate={p.onDuplicate} />}
      <PanelHead title={p.step?.id ?? text('ui.flows.panel.settings')} kind={p.step?.kind} />
      {p.error !== undefined && (
        <Text size="xs" className="flows-panel-error">
          {p.error}
        </Text>
      )}
      <PanelBody {...p} />
    </Stack>
  </aside>
);
