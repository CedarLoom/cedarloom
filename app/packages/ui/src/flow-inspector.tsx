import { EFFORT_LEVELS } from '@cedarloom/core';
import {
  ActionIcon,
  Button,
  Group,
  Menu,
  NativeSelect,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { ArrowRight, Copy } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import {
  type FlowCatalog,
  type FlowDraft,
  type FlowShowResult,
  type FlowTemplate,
  GATE_KINDS,
  instructionMode,
  kindLabel,
  isRecord,
  type KnownModels,
  LIST_BOUNDS,
  MERGE_STRATEGIES,
  newBranch,
  patchItem,
  RISK_CLASSES,
  STEP_KINDS,
  type StepVariable,
  scriptMode,
  TERMINAL_OUTCOMES,
  variablesAt,
  WRITE_ACCESS,
} from './flow-draft.ts';
import {
  checksForStep,
  type FlowRun,
  type FlowStep,
  freeOutcomes,
  stepField,
  TRANSITION_OUTCOMES,
  transitionsOf,
} from './flow-layout.ts';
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
  /** The draft's template, whose earlier steps a placeholder may name, and the scope it saves to. */
  template: FlowTemplate;
  scope: 'user' | 'project';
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
    labels={Object.fromEntries((catalog?.skills ?? []).map((s) => [s.name, `${s.name} (${s.layer})`]))}
    onChange={(v) => onPatch({ skill: v })}
  />
);

// The variables a placeholder of the field may name, to insert at its end: an untrusted one marked, as it reaches a worker as data.
const VariableMenu = ({
  label,
  variables,
  onInsert,
}: {
  label: string;
  variables: readonly StepVariable[];
  onInsert: (placeholder: string) => void;
}): ReactNode => (
  <Menu position="bottom-end">
    <Menu.Target>
      <Button
        size="compact-xs"
        variant="subtle"
        disabled={variables.length === 0}
        aria-label={text('ui.flows.edit.insert-variable-into', { field: label })}
      >
        {text('ui.flows.edit.insert-variable')}
      </Button>
    </Menu.Target>
    <Menu.Dropdown>
      {variables.map((v) => (
        <Menu.Item key={v.name} onClick={() => onInsert(`{{${v.name}}}`)}>
          {v.untrusted ? text('ui.flows.edit.as-data', { name: `{{${v.name}}}` }) : `{{${v.name}}}`}
        </Menu.Item>
      ))}
    </Menu.Dropdown>
  </Menu>
);

const TextField = (p: Pick<KindProps, 'step' | 'onPatch' | 'template' | 'catalog'>): ReactNode => {
  const value = stepField(p.step, 'text') ?? '';
  return (
    <Stack gap={2}>
      <Textarea
        label={text('ui.flows.edit.text')}
        size="xs"
        minRows={2}
        value={value}
        onChange={(e) => p.onPatch({ text: e.currentTarget.value })}
      />
      <Group justify="flex-end">
        <VariableMenu
          label={text('ui.flows.edit.text')}
          variables={variablesAt(p.template, p.step.id, p.catalog, 'text')}
          onInsert={(placeholder) => p.onPatch({ text: value + placeholder })}
        />
      </Group>
    </Stack>
  );
};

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

// An instruction step's file or inline text, its form kept while its file is still unpicked: a file of the template's own layer.
const InstructionFields = (p: KindProps): ReactNode => {
  // The step's own key decides, so undo shows what it restores; a switch whose file is not picked yet waits in pending.
  const [pending, setPending] = useState<'file' | 'inline'>(p.step['file'] !== undefined ? 'file' : 'inline');
  const has = (key: string): boolean => p.step[key] !== undefined;
  const file = has('file') || (!has('text') && pending === 'file');
  const files = (p.catalog?.instructions ?? []).filter((f) => f.layer === p.scope);
  return (
    <>
      <SegmentedControl
        size="xs"
        fullWidth
        aria-label={text('ui.flows.edit.instruction-mode')}
        value={file ? 'file' : 'inline'}
        data={[
          { value: 'file', label: text('ui.flows.edit.instruction-file') },
          { value: 'inline', label: text('ui.flows.edit.instruction-inline') },
        ]}
        onChange={(v) => {
          setPending(v === 'file' ? 'file' : 'inline');
          p.onPatch(instructionMode(v === 'file'));
        }}
      />
      <div className="flows-switched" data-form="instruction">
        {file ? (
          <Select
            label={text('ui.flows.edit.file')}
            value={stepField(p.step, 'file') ?? ''}
            options={['', ...files.map((f) => f.file)]}
            labels={Object.fromEntries(files.map((f) => [f.file, `${f.file} · ${f.sha256.slice(0, 12)}`]))}
            onChange={(v) => p.onPatch({ file: v })}
          />
        ) : (
          <TextField {...p} />
        )}
      </div>
      <RunsOnFields {...p} />
    </>
  );
};

// A command's words: the program, then its arguments.
const commandWords = (step: FlowStep): string[] =>
  Array.isArray(step['run']) ? step['run'].map((w) => (typeof w === 'string' ? w : '')) : [''];
const exitRows = (step: FlowStep): [string, string][] =>
  isRecord(step['exits'])
    ? Object.entries(step['exits']).filter((e): e is [string, string] => typeof e[1] === 'string')
    : [];

// A command's argument rows, each with the safe variables it may take, and a button to add one.
const ArgumentRows = ({
  run,
  variables,
  setRun,
}: {
  run: string[];
  variables: readonly StepVariable[];
  setRun: (next: string[]) => void;
}): ReactNode => (
  <>
    <Text size="xs" fw={600}>
      {text('ui.flows.edit.arguments')}
    </Text>
    {run.slice(1).map((word, i) => {
      const at = i + 1;
      const label = text('ui.flows.edit.argument', { n: at });
      const set = (value: string): void => setRun(run.map((w, j) => (j === at ? value : w)));
      return (
        <Group key={at} gap="xs" wrap="nowrap" align="center">
          <TextInput
            size="xs"
            style={{ flex: 1 }}
            aria-label={label}
            value={word}
            onChange={(e) => set(e.currentTarget.value)}
          />
          <VariableMenu label={label} variables={variables} onInsert={(ph) => set(word + ph)} />
          <Button
            size="compact-xs"
            variant="subtle"
            color="red"
            aria-label={text('ui.flows.edit.remove-argument', { n: at })}
            onClick={() => setRun(run.filter((_, j) => j !== at))}
          >
            ×
          </Button>
        </Group>
      );
    })}
    <Button size="compact-xs" variant="default" onClick={() => setRun([...run, ''])}>
      {text('ui.flows.edit.add-argument')}
    </Button>
  </>
);

// One exit code row: its code, marked where another row has it, its transition, and a button that removes it.
// Why an exit code row is left out of the step, or null: no code, one core refuses (0 to 255, no leading 0), or another row's.
const exitProblem = (rows: readonly [string, string][], at: number): keyof MessagePlaceholders | null => {
  const code = rows[at]?.[0] ?? '';
  if (code === '') return 'ui.flows.edit.exit-empty';
  if (!/^(?:0|[1-9][0-9]{0,2})$/.test(code) || Number(code) > 255) return 'ui.flows.edit.exit-range';
  return rows.findIndex(([other]) => other === code) === at ? null : 'ui.flows.edit.exit-taken';
};

// A row's remove button, named by the row.
const RemoveRow = ({ label, onRemove }: { label: string; onRemove: () => void }): ReactNode => (
  <Button size="compact-xs" variant="subtle" color="red" aria-label={label} onClick={onRemove}>
    ×
  </Button>
);

const ExitRow = ({
  at,
  code,
  to,
  problem,
  rows,
  update,
}: {
  at: number;
  code: string;
  to: string;
  problem: keyof MessagePlaceholders | null;
  rows: [string, string][];
  update: (next: [string, string][]) => void;
}): ReactNode => {
  const id = useId();
  return (
    <Stack gap={0}>
      <Group gap="xs" wrap="nowrap" align="center">
        <TextInput
          size="xs"
          style={{ width: 72 }}
          aria-label={text('ui.flows.edit.exit-code', { n: at + 1 })}
          aria-invalid={problem !== null}
          aria-describedby={id}
          value={code}
          error={problem !== null}
          onChange={(e) =>
            update(rows.map((x, j) => (j === at ? [e.currentTarget.value.replace(/\D/g, ''), x[1]] : x)))
          }
        />
        <NativeSelect
          size="xs"
          style={{ flex: 1 }}
          aria-label={text('ui.flows.edit.exit-outcome', { n: at + 1 })}
          value={to}
          data={[...TRANSITION_OUTCOMES]}
          onChange={(e) => update(rows.map((x, j) => (j === at ? [x[0], e.currentTarget.value] : x)))}
        />
        <RemoveRow
          label={text('ui.flows.edit.remove-exit', { n: at + 1 })}
          onRemove={() => update(rows.filter((_, j) => j !== at))}
        />
      </Group>
      <Text id={id} size="xs" c="red" className="flows-reserved">
        {problem === null ? '' : text(problem)}
      </Text>
    </Stack>
  );
};

// A command's exit codes, each with the transition it takes, and a button to add the first code not named yet. The rows keep the order
// they were added in while a code is typed (a map orders number keys itself); a code another row has is marked and left out until changed.
const ExitRows = ({
  exits,
  setExits,
}: {
  exits: [string, string][];
  setExits: (next: [string, string][]) => void;
}): ReactNode => {
  const [rows, setRows] = useState(exits);
  // What the rows last sent: exits that differ from it came from elsewhere (undo, redo), which the rows take.
  const [sent, setSent] = useState(exits);
  if (JSON.stringify(exits) !== JSON.stringify(sent)) {
    setRows(exits);
    setSent(exits);
  }
  const update = (next: [string, string][]): void => {
    const kept = next.filter((_, i) => exitProblem(next, i) === null);
    setRows(next);
    setSent(kept);
    setExits(kept);
  };
  const free = Array.from({ length: 256 }, (_, i) => String(i)).find((c) => !rows.some(([code]) => code === c)) ?? '0';
  return (
    <>
      <Text size="xs" fw={600}>
        {text('ui.flows.edit.exits')}
      </Text>
      {rows.map(([code, to], i) => (
        <ExitRow key={i} at={i} code={code} to={to} problem={exitProblem(rows, i)} rows={rows} update={update} />
      ))}
      <Button size="compact-xs" variant="default" onClick={() => update([...rows, [free, 'ok']])}>
        {text('ui.flows.edit.add-exit')}
      </Button>
    </>
  );
};

// The owner's command: its program, its argument rows and its exit codes.
const CommandFields = (p: KindProps): ReactNode => {
  const run = commandWords(p.step);
  const setRun = (next: string[]): void => p.onPatch({ run: next });
  return (
    <>
      <Field
        label={text('ui.flows.edit.program')}
        value={run[0] ?? ''}
        onChange={(v) => setRun([v, ...run.slice(1)])}
      />
      <ArgumentRows run={run} variables={variablesAt(p.template, p.step.id, p.catalog, 'run')} setRun={setRun} />
      <ExitRows
        exits={exitRows(p.step)}
        setExits={(next) => p.onPatch({ exits: next.length > 0 ? Object.fromEntries(next) : undefined })}
      />
    </>
  );
};

// A script step: a registered CedarLoom script, or in a builtin or user template the owner's command, which a project template refuses.
const ScriptFields = (p: KindProps): ReactNode => {
  const command = Array.isArray(p.step['run']);
  const project = p.scope === 'project';
  return (
    <>
      <SegmentedControl
        size="xs"
        fullWidth
        aria-label={text('ui.flows.edit.script-mode')}
        aria-describedby={project ? `${p.step.id}-command-reason` : undefined}
        value={command ? 'command' : 'script'}
        data={[
          { value: 'script', label: text('ui.flows.edit.script-cedarloom') },
          { value: 'command', label: text('ui.flows.edit.script-command'), disabled: project },
        ]}
        onChange={(v) => p.onPatch(scriptMode(v === 'command'))}
      />
      <Text id={`${p.step.id}-command-reason`} size="xs" c="dimmed" className="flows-reserved">
        {project ? text('ui.flows.edit.command-project') : ''}
      </Text>
      <div className="flows-switched" data-form="script">
        {command ? (
          <CommandFields {...p} />
        ) : (
          <Select
            label={text('ui.flows.edit.script')}
            value={stepField(p.step, 'script') ?? ''}
            options={['', ...(p.catalog?.scripts.map((s) => s.id) ?? [])]}
            onChange={(script) => p.onPatch({ script })}
          />
        )}
      </div>
    </>
  );
};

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
  script: ScriptFields,
  skill: SkillFields,
  instruction: InstructionFields,
  parallel: ParallelFields,
  fanOut: FanOutFields,
  merge: MergeFields,
};

// The single field a gate or end step adds to the fields every step has.
const ONE_FIELD: Record<
  string,
  { key: string; label: keyof MessagePlaceholders; options: (c: FlowCatalog | null) => readonly string[] }
> = {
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

// What a step's kind fields take of the inspector: the step, the draft's template and scope, and what its fields offer.
const kindPropsOf = (p: InspectorProps & { step: FlowStep }, onPatch: KindProps['onPatch']): KindProps => ({
  step: p.step,
  template: p.draft.template,
  scope: p.draft.scope,
  catalog: p.catalog,
  knownModels: p.knownModels,
  fanOuts: p.draft.template.steps.filter((s) => s.kind === 'fanOut').map((s) => s.id),
  onPatch,
});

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
      <KindFields key={step.id} {...kindPropsOf(p, onPatch)} />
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
