import { EFFORT_LEVELS, TRANSITION_OUTCOMES } from '@cedarloom/core';
import { Button, Group, Menu, NativeSelect, SegmentedControl, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { type ReactNode, useId, useState } from 'react';
import { branchesAccess, branchPlace } from './flow-branches.ts';
import {
  type FlowCatalog,
  type FlowTemplate,
  GATE_KINDS,
  instructionMode,
  type KnownModels,
  LIST_BOUNDS,
  LOOP_ROUNDS,
  loopRounds,
  MERGE_STRATEGIES,
  newBranch,
  patchItem,
  type StepVariable,
  scriptMode,
  TERMINAL_OUTCOMES,
  variablesAt,
} from './flow-draft.ts';
import { type FlowStep, stepField } from './flow-step.ts';
import { text } from './message.ts';
import type { MessagePlaceholders } from './messages/catalog.ts';
import { Field, Select, IdField } from './flow-fields.tsx';
import { isObject } from './setting-rows.ts';

export interface KindProps {
  step: FlowStep;
  /** The draft's template, whose earlier steps a placeholder may name, and the scope it saves to. */
  template: FlowTemplate;
  scope: 'user' | 'project';
  /** Whether the step is one of a branch, whose end step may end with findings. */
  inBranch: boolean;
  catalog: FlowCatalog | null;
  knownModels: KnownModels;
  /** The draft's fanOut steps, which a merge step can merge. */
  fanOuts: readonly string[];
  onPatch: (patch: Record<string, unknown>) => void;
  /** Selects another step by its place from here, such as one of a branch. */
  onPick: (place: string) => void;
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

// Who reads the change in a review step: unset follows the setting flow.reviewCommand.
const ReviewCommandField = ({ step, onPatch }: KindProps): ReactNode =>
  step['role'] === 'review' || step['role'] === 'securityReview' ? (
    <Select
      label={text('ui.flows.edit.review-command')}
      value={typeof step['reviewCommand'] === 'boolean' ? String(step['reviewCommand']) : ''}
      options={['', 'true', 'false']}
      labels={{
        true: text('ui.flows.edit.review-command-agent'),
        false: text('ui.flows.edit.review-command-skill'),
      }}
      onChange={(v) => onPatch({ reviewCommand: v === '' ? '' : v === 'true' })}
    />
  ) : null;

// The rounds of the review loop a review step starts.
const LoopField = ({ step, onPatch }: Pick<KindProps, 'step' | 'onPatch'>): ReactNode => (
  <Select
    label={text('ui.flows.edit.loop')}
    value={String(loopRounds(step) ?? '')}
    options={['', ...Array.from({ length: LOOP_ROUNDS.max }, (_, index) => String(index + 1))]}
    onChange={(v) => onPatch({ loop: v === '' ? undefined : { rounds: Number(v) } })}
  />
);

const SkillFields = (p: KindProps): ReactNode => (
  <>
    <SkillField {...p} />
    <ReviewCommandField {...p} />
    <RunsOnFields {...p} />
    {(p.step['role'] === 'review' || loopRounds(p.step) !== null) && <LoopField {...p} />}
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
  isObject(step['exits'])
    ? Object.entries(step['exits']).filter((e): e is [string, string] => typeof e[1] === 'string')
    : [];

// A row's remove button, named by the row.
const RemoveRow = ({ label, onRemove }: { label: string; onRemove: () => void }): ReactNode => (
  <Button size="compact-xs" variant="subtle" color="red" aria-label={label} onClick={onRemove}>
    ×
  </Button>
);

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
          <RemoveRow
            label={text('ui.flows.edit.remove-argument', { n: at })}
            onRemove={() => setRun(run.filter((_, j) => j !== at))}
          />
        </Group>
      );
    })}
    <Button size="compact-xs" variant="default" onClick={() => setRun([...run, ''])}>
      {text('ui.flows.edit.add-argument')}
    </Button>
  </>
);

// Why an exit code row is left out of the step, or null: no code, one core refuses (0 to 255, no leading 0), or another row's.
const exitProblem = (rows: readonly [string, string][], at: number): keyof MessagePlaceholders | null => {
  const code = rows[at]?.[0] ?? '';
  if (code === '') return 'ui.flows.edit.exit-empty';
  if (!/^(?:0|[1-9][0-9]{0,2})$/.test(code) || Number(code) > 255) return 'ui.flows.edit.exit-range';
  return rows.findIndex(([other]) => other === code) === at ? null : 'ui.flows.edit.exit-taken';
};

// One exit code row: its code, marked with why the step leaves it out, its transition, and a button that removes it.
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
      <Text id={id} size="xs" c="var(--cl-danger-text)" className="flows-reserved" role="alert">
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
  // What the rows last sent, in the order the step gives them back: exits that differ from it came from elsewhere (undo, redo), which the
  // rows take.
  const [sent, setSent] = useState(exits);
  if (JSON.stringify(exits) !== JSON.stringify(sent)) {
    setRows(exits);
    setSent(exits);
  }
  const update = (next: [string, string][]): void => {
    const kept = next.filter((_, i) => exitProblem(next, i) === null);
    setRows(next);
    setSent(Object.entries(Object.fromEntries(kept)));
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

const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isObject) : []);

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
  onPick,
}: {
  branch: Record<string, unknown>;
  index: number;
  taken: readonly string[];
  onPick: (stepId: string) => void;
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
      <Group gap={4} role="group" aria-label={text('ui.flows.edit.branch-steps', { n: index + 1 })}>
        {steps.map((id) => (
          <Button key={id} size="compact-xs" variant="default" onClick={() => onPick(id)}>
            {id}
          </Button>
        ))}
      </Group>
    </fieldset>
  );
};

const ParallelFields = (p: KindProps): ReactNode => {
  const branches = records(p.step['branches']);
  const onBranches = (next: Record<string, unknown>[]): void =>
    p.onPatch({ branches: next, writeAccess: branchesAccess(next) });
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
          onPick={(id) => p.onPick(branchPlace(p.step.id, stepField(branch, 'id') ?? '', id))}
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
  { key: string; label: keyof MessagePlaceholders; options: (inBranch: boolean) => readonly string[] }
> = {
  gate: { key: 'gateKind', label: 'ui.flows.edit.gate-kind', options: () => GATE_KINDS },
  end: {
    key: 'outcome',
    label: 'ui.flows.edit.outcome',
    options: (inBranch) => (inBranch ? [...TERMINAL_OUTCOMES, 'findings'] : TERMINAL_OUTCOMES),
  },
};

export const KindFields = (p: KindProps): ReactNode => {
  const Fields = KIND_FIELDS[p.step.kind];
  if (Fields !== undefined) return <Fields {...p} />;
  const one = ONE_FIELD[p.step.kind];
  if (one === undefined) return null;
  return (
    <Select
      label={text(one.label)}
      value={stepField(p.step, one.key) ?? ''}
      options={['', ...one.options(p.inBranch)]}
      onChange={(value) => p.onPatch({ [one.key]: value })}
    />
  );
};
