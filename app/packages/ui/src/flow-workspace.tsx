import './flows.css';
import { Anchor, Button, CloseButton, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { useDraftCheck } from './flow-check.ts';
import type { HistoryControls } from './flow-controls.tsx';
import { changeIn, type FoundStep, stepAt } from './flow-branches.ts';
import { FlowDiagram } from './flow-diagram.tsx';
import {
  addStep,
  draftFromShown,
  type FlowCatalog,
  type FlowDraft,
  type FlowShowResult,
  type FlowTemplate,
  type KnownModels,
  nextStepId,
  parseDefinitionJson,
  removeStep,
  setTransition,
  updateGate,
  updateMeta,
  updateStep,
} from './flow-draft.ts';
import { FlowInspector } from './flow-inspector.tsx';
import { STEP_ID_FIELD } from './flow-fields.tsx';
import { FlowOverview } from './flow-overview.tsx';
import { TasksLegend } from './flow-parts.tsx';
import { useRiskSkips } from './flow-risk.tsx';
import { type FlowRun, runsByStep } from './flow-runs.ts';
import { stepField } from './flow-step.ts';
import { DefinitionPanel, ExtensionChecks } from './flow-panels.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { FLOWS_TABS, type FlowsSearch } from './view-search.ts';
import { ViewTabs } from './view-tabs.tsx';
import { type RunList } from './flows.tsx';

interface WorkspaceProps {
  client: Api;
  draft: FlowDraft;
  shown: FlowShowResult | null;
  tab: FlowsSearch['tab'];
  stepId: string | undefined;
  runs: RunList['runs'];
  catalog: FlowCatalog | null;
  knownModels: KnownModels;
  clone: string | undefined;
  hasClone: boolean;
  history: HistoryControls;
  onDuplicate: () => void;
  onPickStep: (step: string | undefined) => void;
  /** Opens a step in the view Steps. */
  onOpenStep: (step: string) => void;
  onChange: (next: FlowDraft) => void;
}

const applyJson = (
  draft: FlowDraft,
  raw: string,
  onChange: (next: FlowDraft) => void,
): { ok: true; formatted: string } | { ok: false; error: string } => {
  const parsed = parseDefinitionJson(raw);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  onChange({ ...draft, template: parsed.template, dirty: true });
  return { ok: true, formatted: JSON.stringify(parsed.template, null, 2) };
};

type Mutate = (fn: (template: FlowTemplate) => FlowTemplate) => void;

interface Editing {
  mutate: Mutate;
  check: ReturnType<typeof useDraftCheck>;
  invalidStep: string | undefined;
  onDelete: (stepIds: readonly string[], transitions: readonly { from: string; outcome: string }[]) => void;
  onAddStep: (kind: string) => void;
  onRename: (stepId: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  /** Gives the element that takes the keys the focus a removed step or line held. */
  takeFocus: () => void;
}

const isTyping = (target: EventTarget): boolean =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement ||
  (target instanceof HTMLElement && target.isContentEditable);

// Focuses the step id field once the panel shows the step to rename.
const focusIdField = (): void =>
  void requestAnimationFrame(() => {
    const field = document.getElementById(STEP_ID_FIELD);
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    }
  });

type KeyAction = 'deselect' | 'undo' | 'redo' | 'rename';

const undoKeyOf = (event: KeyboardEvent): KeyAction | null => {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return null;
  return event.shiftKey ? 'redo' : 'undo';
};

// What a key pressed in the workspace does; keys typed into a field keep their own meaning.
const keyActionOf = (event: KeyboardEvent, editable: boolean, selected: boolean): KeyAction | null => {
  if (isTyping(event.target)) return null;
  if (event.key === 'Escape') return 'deselect';
  if (!editable) return null;
  return event.key === 'F2' && selected ? 'rename' : undoKeyOf(event);
};

const useEditing = (p: WorkspaceProps, selected: string | undefined, takeFocus: () => void): Editing => {
  const { draft, onChange, onPickStep, history } = p;
  const check = useDraftCheck(p.client, p.clone, draft);
  const mutate: Mutate = (fn) => {
    const next = fn(draft.template);
    if (next !== draft.template) onChange({ ...draft, template: next, dirty: true });
  };
  const actions: Record<KeyAction, () => void> = {
    deselect: () => onPickStep(undefined),
    undo: history.onUndo,
    redo: history.onRedo,
    rename: focusIdField,
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Keys in a menu or popover bubble here through the portal; they belong to it.
    if (event.defaultPrevented || !(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
    const action = keyActionOf(event, !draft.readOnly, selected !== undefined);
    if (action === null) return;
    event.preventDefault();
    actions[action]();
  };
  return {
    mutate,
    check,
    invalidStep: check.state === 'invalid' ? check.step : undefined,
    onDelete: (stepIds, transitions) => {
      // A flow keeps at least one step.
      const removed = stepIds.length < draft.template.steps.length ? stepIds : [];
      mutate((t) =>
        transitions.reduce((acc, e) => setTransition(acc, e.from, e.outcome, ''), removed.reduce(removeStep, t)),
      );
      if (selected !== undefined && removed.includes(selected)) onPickStep(undefined);
      if (removed.length > 0 || transitions.length > 0) takeFocus();
    },
    onAddStep: (kind) => {
      const beside = stepAt(draft.template, selected);
      const scope = beside?.scope ?? '';
      const id = nextStepId((beside?.template ?? draft.template).steps, kind);
      mutate((t) =>
        changeIn(t, scope, (inside) => addStep(inside, id, kind, beside && stepField(beside.step, 'stage'))),
      );
      onPickStep(`${scope}${id}`);
    },
    onRename: (stepId) => {
      onPickStep(stepId);
      focusIdField();
    },
    onKeyDown,
    takeFocus,
  };
};

const FlowTabs = ({
  p,
  selected,
  editing,
  runsMap,
  skipped,
}: {
  p: WorkspaceProps;
  selected: string | undefined;
  editing: Editing;
  runsMap: ReadonlyMap<string, FlowRun[]>;
  skipped: ReadonlySet<string>;
}): ReactNode => {
  const { template, readOnly } = p.draft;
  const { mutate } = editing;
  const { name, steps: all, entry } = template;
  const flow = { name, steps: all, entry, selectedId: selected, runsMap, skipped };
  const overview = <FlowOverview {...flow} onOpen={p.onOpenStep} />;
  const steps = (
    <FlowDiagram
      {...flow}
      checks={p.shown?.extensionChecks ?? []}
      readOnly={readOnly}
      invalidStep={editing.invalidStep}
      check={editing.check}
      history={p.history}
      onSelect={p.onPickStep}
      onRename={editing.onRename}
      onConnect={(fromId, outcome, toId) => mutate((t) => setTransition(t, fromId, outcome, toId))}
      onDelete={editing.onDelete}
      onAddStep={editing.onAddStep}
    />
  );
  const definition = (
    <DefinitionPanel template={template} readOnly={readOnly} onApply={(raw) => applyJson(p.draft, raw, p.onChange)} />
  );
  return (
    <ViewTabs
      tabs={FLOWS_TABS}
      tab={p.tab}
      name={(one) => text('ui.flows.tab', { tab: one })}
      panels={{ overview, steps, definition }}
    />
  );
};

/** The shown flow's name, what runs in it, a link to its triggers, its description and extension checks. */
export const FlowHeader = ({
  name,
  description,
  templateId,
  clone,
  checks,
  facts,
  picker,
}: {
  name: string;
  description: string | undefined;
  templateId: string;
  clone: string | undefined;
  checks: NonNullable<WorkspaceProps['shown']>['extensionChecks'];
  /** What runs in it, beside its name. */
  facts: ReactNode;
  /** What marks its steps, before the link. */
  picker?: ReactNode;
}): ReactNode => (
  <Stack gap={4}>
    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
      <Group gap="sm">
        <Text fw={600} size="lg">
          {name}
        </Text>
        {facts}
      </Group>
      <Group gap="sm">
        {picker}
        {templateId !== '' && (
          <Anchor
            size="sm"
            renderRoot={(linkProps) => (
              <Link
                to="/triggers"
                search={{ flow: templateId, ...(clone === undefined ? {} : { clone }) }}
                {...linkProps}
              />
            )}
          >
            {text('ui.flows.triggers-link')}
          </Anchor>
        )}
      </Group>
    </Group>
    <Text size="sm" c="dimmed">
      {description}
    </Text>
    <ExtensionChecks checks={checks} />
  </Stack>
);

// What the CLI, the live check and the journal say of the step at `place`; the last two name the flow's own steps alone, none of a branch.
const factsOf = (
  p: WorkspaceProps,
  place: string,
  check: Editing['check'],
  runsMap: ReadonlyMap<string, FlowRun[]>,
) => ({
  shown: p.shown,
  runs: runsMap.get(place) ?? [],
  error: check.state === 'invalid' && check.step === place ? check.message : undefined,
});

// Closes the picked step where its panel lies over the page.
const CloseStep = ({ p, editing }: { p: WorkspaceProps; editing: Editing }): ReactNode => (
  <CloseButton
    className="flows-inspector-close"
    aria-label={text('ui.proposals.close-dialog')}
    onClick={() => {
      p.onPickStep(undefined);
      editing.takeFocus();
    }}
  />
);

const WorkspacePanel = ({
  p,
  selected,
  editing,
  runsMap,
}: {
  p: WorkspaceProps;
  selected: FoundStep | undefined;
  editing: Editing;
  runsMap: ReadonlyMap<string, FlowRun[]>;
}): ReactNode => {
  const { step, scope, template } = selected ?? { step: undefined, scope: '', template: p.draft.template };
  // A step of a branch is edited as a step of that branch, by the same functions.
  const mutate: Mutate = (fn) => editing.mutate((t) => changeIn(t, scope, fn));
  const onPickStep = (id: string): void => p.onPickStep(`${scope}${id}`);
  return (
    <FlowInspector
      close={step !== undefined && <CloseStep p={p} editing={editing} />}
      draft={{ ...p.draft, template }}
      step={step}
      scope={scope}
      {...factsOf(p, `${scope}${step?.id ?? ''}`, editing.check, runsMap)}
      catalog={p.catalog}
      knownModels={p.knownModels}
      hasClone={p.hasClone}
      onPick={onPickStep}
      onDuplicate={p.onDuplicate}
      onPatchStep={(id, patch) => {
        mutate((t) => updateStep(t, id, patch));
        const nextId = patch['id'];
        if (typeof nextId === 'string' && nextId !== '' && nextId !== id) onPickStep(nextId);
      }}
      onSetTransition={(id, outcome, target) => mutate((t) => setTransition(t, id, outcome, target))}
      onRemoveStep={(id) => {
        if (scope === '') editing.onDelete([id], []);
        else {
          mutate((t) => removeStep(t, id));
          p.onPickStep(scope.split('/').slice(0, -2).join('/'));
          editing.takeFocus();
        }
      }}
      onPatchMeta={(patch) => mutate((t) => updateMeta(t, patch))}
      onScope={(to) => p.onChange({ ...p.draft, scope: to, dirty: true })}
      onGate={(risk, field, value) => mutate((t) => updateGate(t, risk, field, value))}
    />
  );
};

const FlowWorkspace = (p: WorkspaceProps): ReactNode => {
  const { draft, shown } = p;
  const { template } = draft;
  const selected = stepAt(template, p.stepId);
  const place = selected === undefined ? undefined : p.stepId;
  const keys = useRef<HTMLDivElement>(null);
  const editing = useEditing(p, place, () => keys.current?.focus({ preventScroll: true }));
  const runsMap = runsByStep(p.runs, shown?.id ?? template.id, template.steps);
  // The overview takes the whole width: a click on a step opens it beside its panel in the view Steps.
  const whole = p.tab === undefined || p.tab === 'overview';
  const { picker, skipped } = useRiskSkips(p.client, p.clone, template);
  return (
    <Stack gap="md">
      <FlowHeader
        name={template.name}
        description={template.description}
        templateId={shown?.id ?? template.id}
        clone={p.clone}
        checks={shown?.extensionChecks ?? []}
        facts={<TasksLegend count={[...runsMap.values()].reduce((sum, runs) => sum + runs.length, 0)} />}
        picker={picker}
      />
      {/* Focusable by click alone, so the keys reach it after a click on the canvas background, and after a removal. */}
      <div ref={keys} className="flows-workspace" data-whole={whole} tabIndex={-1} onKeyDown={editing.onKeyDown}>
        <FlowTabs p={p} selected={place} editing={editing} runsMap={runsMap} skipped={skipped} />
        {!whole && <WorkspacePanel p={p} selected={selected} editing={editing} runsMap={runsMap} />}
      </div>
    </Stack>
  );
};

interface StageProps extends Omit<WorkspaceProps, 'draft' | 'shown' | 'hasClone' | 'clone'> {
  client: Api;
  clone: string | undefined;
  activeId: string | undefined;
  hasTemplates: boolean;
  draft: FlowDraft | null;
  /** Whether no listed template stands behind the draft, which then shows alone. */
  unlisted: boolean;
  stale: boolean;
  onSyncDraft: (shown: FlowShowResult) => void;
  onReload: () => void;
}

/** Says that the shown flow changed on disk under a draft, with Reload. */
export const StaleNotice = ({ onReload }: { onReload: () => void }): ReactNode => (
  <Group gap="sm" mb="xs" role="status">
    <Text size="xs" c="var(--cl-danger-text)">
      {text('ui.flows.edit.stale-notice')}
    </Text>
    <Button size="compact-xs" variant="default" onClick={onReload}>
      {text('ui.flows.edit.reload')}
    </Button>
  </Group>
);

export const FlowStage = (p: StageProps): ReactNode => {
  const shared = {
    client: p.client,
    history: p.history,
    onDuplicate: p.onDuplicate,
    tab: p.tab,
    stepId: p.stepId,
    runs: p.runs,
    catalog: p.catalog,
    knownModels: p.knownModels,
    clone: p.clone,
    hasClone: p.clone !== undefined,
    onPickStep: p.onPickStep,
    onOpenStep: p.onOpenStep,
    onChange: p.onChange,
  };
  const draft = p.draft;
  const stale = draft !== null && draft.expect !== 'none' && p.stale;
  if (draft !== null && p.unlisted)
    return (
      <div className="flows-stage">
        <FlowWorkspace {...shared} draft={draft} shown={null} />
      </div>
    );
  if (p.activeId === undefined)
    return (
      <div className="flows-stage">
        <Text size="sm" c="dimmed">
          {text(p.hasTemplates ? 'ui.flows.no-valid' : 'ui.flows.empty')}
        </Text>
      </div>
    );
  const id = p.activeId;
  return (
    <div className="flows-stage">
      <Load
        queryKey={['flows', 'show', p.clone ?? null, id]}
        request={() => p.client.GET('/api/flows/show', { params: { query: { id, ...cloneQuery(p.clone) } } })}
      >
        {(shown) => (
          <>
            <SyncShown shown={shown} onSync={p.onSyncDraft} />
            {stale && <StaleNotice onReload={p.onReload} />}
            <FlowWorkspace {...shared} draft={draft ?? draftFromShown(shown)} shown={shown} />
          </>
        )}
      </Load>
    </div>
  );
};

const SyncShown = ({ shown, onSync }: { shown: FlowShowResult; onSync: (s: FlowShowResult) => void }): null => {
  useEffect(() => onSync(shown), [shown, onSync]);
  return null;
};
