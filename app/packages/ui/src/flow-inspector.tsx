import { ActionIcon, Button, Group, NativeSelect, Stack, Text, TextInput } from '@mantine/core';
import { ArrowRight, Copy } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  type FlowCatalog,
  type FlowDraft,
  type FlowShowResult,
  kindLabel,
  type KnownModels,
  RISK_CLASSES,
  STEP_KINDS,
  takesWhen,
  whenLabels,
  WRITE_ACCESS,
} from './flow-draft.ts';
import type { FlowRun } from './flow-runs.ts';
import { branchPlace } from './flow-branches.ts';
import { branchesOf, checksForStep, type FlowStep, freeOutcomes, stepField, transitionsOf } from './flow-step.ts';
import { ExtensionChecks } from './flow-panels.tsx';
import { Failed, refusalText } from './load.tsx';
import { ShowMore } from './show-more.tsx';
import { text } from './message.ts';
import { STEP_ID_FIELD, parseNum, Field, Select, IdField } from './flow-fields.tsx';
import { type KindProps, KindFields } from './flow-kind-fields.tsx';
import { WHEN_LABELS, WhenFields } from './flow-when-fields.tsx';
import { isObject } from './setting-rows.ts';

// A new transition: an outcome the step may still route (freeOutcomes: ok and fail alone for a parallel or fanOut step), and its target.
const AddTransition = ({
  stepIds,
  free,
  onAdd,
}: {
  stepIds: readonly string[];
  free: readonly string[];
  onAdd: (o: string, t: string) => void;
}): ReactNode => {
  const [picked, setOutcome] = useState('');
  const outcome = free.includes(picked) ? picked : '';
  const [target, setTarget] = useState(stepIds[0] ?? '');
  const selected = target === '' || stepIds.includes(target) ? target : (stepIds[0] ?? '');
  return (
    <Group gap="xs" align="flex-end" wrap="nowrap">
      <NativeSelect
        size="xs"
        style={{ width: 104 }}
        value={outcome}
        data={[
          { value: '', label: text('ui.flows.edit.outcome-placeholder') },
          ...free.map((o) => ({ value: o, label: o })),
        ]}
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
    <AddTransition key={step.id} stepIds={stepIds} free={freeOutcomes(step)} onAdd={onSet} />
  </Stack>
);

const gateNumber = (template: FlowDraft['template'], risk: string, field: string): string => {
  const gates = template['gates'];
  if (!isObject(gates)) return '';
  const entry = gates[risk];
  if (!isObject(entry)) return '';
  const val = entry[field];
  return typeof val === 'number' ? String(val) : '';
};

export interface InspectorProps {
  /** Closes the step, where one is picked. */
  close?: ReactNode;
  draft: FlowDraft;
  step: FlowStep | undefined;
  /** Where the step sits: '' for the flow itself, else the branch, whose steps `draft` then holds as its own. */
  scope: string;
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
export const Row = ({ label, value, onPick }: { label: string; value: string; onPick?: () => void }): ReactNode => (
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
  'stage',
  'role',
  'modelRole',
  'agent',
  'model',
  'effort',
  'skill',
  'reviewCommand',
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
  return typeof value === 'boolean' ? String(value) : stepField(step, key);
};

// The skill file a step resolves to, or the instruction file it names, as `cedarloom flow resolve` reads them.
const ResolvedRows = ({ shown, place }: { shown: InspectorProps['shown']; place: string }): ReactNode => {
  const resolved = shown?.resolvedSteps?.find((r) => r.step === place);
  const instruction = shown?.resolvedInstructions?.find((r) => r.step === place);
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

// How many tasks of a step show before Show all.
const FIRST = 10;

// What the step resolves to and runs, shown for every template.
const StepFacts = (p: InspectorProps & { step: FlowStep }): ReactNode => {
  return (
    <>
      <ResolvedRows shown={p.shown} place={`${p.scope}${p.step.id}`} />
      {p.shown?.resolveError != null && <Failed message={refusalText(p.shown.resolveError)} focus={false} />}
      {p.runs.length > 0 && (
        <ShowMore key={p.step.id} items={p.runs} count={FIRST}>
          {(first) => (
            <dl className="flows-panel-rows" aria-label={text('ui.flows.active-runs')}>
              {first.map((run) => (
                <Row
                  key={run.runId}
                  label={`${run.repo ?? text('ui.flows.local')}${run.pr === null ? '' : `#${String(run.pr)}`}`}
                  value={run.runId}
                />
              ))}
            </dl>
          )}
        </ShowMore>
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
        {(['has', 'lacks'] as const).map((key) => {
          const labels = whenLabels(step, key);
          return labels.length === 0 ? null : (
            <Row key={key} label={text(WHEN_LABELS[key])} value={labels.join(', ')} />
          );
        })}
      </dl>
      {branchesOf(step).length > 0 && (
        <dl className="flows-panel-rows" aria-label={text('ui.flows.edit.branches')}>
          {branchesOf(step).flatMap((branch) =>
            branch.steps.map(({ id }) => {
              const place = branchPlace(step.id, branch.id, id);
              return <Row key={place} label={branch.id} value={id} onPick={() => p.onPick(place)} />;
            }),
          )}
        </dl>
      )}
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

// What a step's kind fields take of the inspector: the step, the draft's template and scope, and what its fields offer.
const kindPropsOf = (p: InspectorProps & { step: FlowStep }, onPatch: KindProps['onPatch']): KindProps => ({
  step: p.step,
  template: p.draft.template,
  scope: p.draft.scope,
  inBranch: p.scope !== '',
  catalog: p.catalog,
  knownModels: p.knownModels,
  fanOuts: p.draft.template.steps.filter((s) => s.kind === 'fanOut').map((s) => s.id),
  onPatch,
  onPick: p.onPick,
});

const StageField = ({
  step,
  onPatch,
}: {
  step: FlowStep;
  onPatch: (patch: Record<string, unknown>) => void;
}): ReactNode => (
  <Field
    label={text('ui.flows.edit.stage')}
    value={stepField(step, 'stage') ?? ''}
    onChange={(stage) => onPatch({ stage })}
  />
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
        labels={Object.fromEntries(STEP_KINDS.map((k) => [k, kindLabel(k)]))}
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
      {step.kind !== 'end' && p.scope === '' && <StageField step={step} onPatch={onPatch} />}
      <KindFields key={step.id} {...kindPropsOf(p, onPatch)} />
      {takesWhen(step.kind) && <WhenFields key={`${step.id}-when`} step={step} onPatch={onPatch} />}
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
        {kindLabel(kind)}
      </span>
    )}
  </Group>
);

/** Says why the shown flow is read-only, with Duplicate to edit. */
export const ReadOnlyNote = ({ note, onDuplicate }: { note: string; onDuplicate: () => void }): ReactNode => (
  <Stack gap={6}>
    <Text size="xs" c="dimmed">
      {note}
    </Text>
    <Button
      size="compact-sm"
      leftSection={<Copy size={14} />}
      onClick={(event) => {
        // The button goes with the note, so the panel of the copy takes the focus.
        const stage = event.currentTarget.closest('.flows-stage');
        flushSync(onDuplicate);
        stage?.querySelector('aside')?.focus();
      }}
    >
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
  <aside
    className="flows-inspector"
    data-step={p.step !== undefined || undefined}
    aria-label={text('ui.flows.edit.inspector')}
    tabIndex={0}
  >
    <Stack gap="sm">
      {p.close}
      {p.draft.readOnly && <ReadOnlyNote note={text('ui.flows.edit.readonly')} onDuplicate={p.onDuplicate} />}
      <PanelHead
        title={p.step === undefined ? text('ui.flows.panel.settings') : `${p.scope}${p.step.id}`}
        kind={p.step?.kind}
      />
      {p.error !== undefined && (
        <Text size="xs" className="flows-panel-error">
          {p.error}
        </Text>
      )}
      <PanelBody {...p} />
    </Stack>
  </aside>
);
