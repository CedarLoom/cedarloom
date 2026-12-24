import './flows.css';
import { Anchor, Button, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { XYPosition } from '@xyflow/react';
import { type KeyboardEvent, type ReactNode, useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { useDraftCheck } from './flow-check.ts';
import type { HistoryControls } from './flow-controls.tsx';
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
import { runsByStep } from './flow-layout.ts';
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
  onChange: (next: FlowDraft) => void;
  /** The session layout key of a draft not saved yet: each new or duplicated draft keeps its own moved steps. */
  layoutKey: string | undefined;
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

interface SessionLayout {
  key: string;
  moved: Readonly<Record<string, XYPosition>>;
  onMove: (stepId: string, position: XYPosition) => void;
  onReset: () => void;
}

// Moved steps keep their place while the template stays open; the flow file holds no layout.
const useSessionLayout = (key: string): SessionLayout => {
  const [state, setState] = useState<{ key: string; moved: Record<string, XYPosition> }>({ key, moved: {} });
  const moved = state.key === key ? state.moved : {};
  return {
    key,
    moved,
    onMove: (stepId, position) =>
      setState((prev) => ({ key, moved: { ...(prev.key === key ? prev.moved : {}), [stepId]: position } })),
    onReset: () => setState({ key, moved: {} }),
  };
};

type Mutate = (fn: (template: FlowTemplate) => FlowTemplate) => void;

interface Editing {
  mutate: Mutate;
  check: ReturnType<typeof useDraftCheck>;
  invalidStep: string | undefined;
  onDelete: (stepIds: readonly string[], transitions: readonly { from: string; outcome: string }[]) => void;
  onAddStep: (kind: string, position: XYPosition) => void;
  onRename: (stepId: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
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

const useEditing = (p: WorkspaceProps, selected: string | undefined, positions: SessionLayout): Editing => {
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
    },
    onAddStep: (kind, position) => {
      const id = nextStepId(draft.template.steps, kind);
      mutate((t) => addStep(t, id, kind));
      positions.onMove(id, position);
      onPickStep(id);
    },
    onRename: (stepId) => {
      onPickStep(stepId);
      focusIdField();
    },
    onKeyDown,
  };
};

const FlowTabs = ({
  p,
  selected,
  positions,
  editing,
}: {
  p: WorkspaceProps;
  selected: string | undefined;
  positions: SessionLayout;
  editing: Editing;
}): ReactNode => {
  const { template, readOnly } = p.draft;
  const { mutate } = editing;
  const diagram = (
    <FlowDiagram
      key={positions.key}
      name={template.name}
      steps={template.steps}
      entry={template.entry}
      selectedId={selected}
      checks={p.shown?.extensionChecks ?? []}
      runsMap={runsByStep(p.runs, p.shown?.id ?? template.id)}
      readOnly={readOnly}
      moved={positions.moved}
      invalidStep={editing.invalidStep}
      check={editing.check}
      history={p.history}
      onMove={positions.onMove}
      onResetLayout={positions.onReset}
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
      panels={{ diagram, definition }}
    />
  );
};

/** The shown flow's name, a link to its triggers, its description and extension checks. */
export const FlowHeader = ({
  name,
  description,
  templateId,
  clone,
  checks,
}: {
  name: string;
  description: string | undefined;
  templateId: string;
  clone: string | undefined;
  checks: NonNullable<WorkspaceProps['shown']>['extensionChecks'];
}): ReactNode => (
  <Stack gap={4}>
    <Group justify="space-between" align="center" wrap="wrap" gap="xs">
      <Text fw={600} size="lg">
        {name}
      </Text>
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
    <Text size="sm" c="dimmed">
      {description}
    </Text>
    <ExtensionChecks checks={checks} />
  </Stack>
);

const WorkspacePanel = ({
  p,
  selected,
  editing,
}: {
  p: WorkspaceProps;
  selected: FlowTemplate['steps'][number] | undefined;
  editing: Editing;
}): ReactNode => {
  const { draft, shown, onChange, onPickStep } = p;
  const { mutate, check } = editing;
  const runs = runsByStep(p.runs, shown?.id ?? draft.template.id);
  return (
    <FlowInspector
      draft={draft}
      step={selected}
      shown={shown}
      runs={selected === undefined ? [] : (runs.get(selected.id) ?? [])}
      catalog={p.catalog}
      knownModels={p.knownModels}
      hasClone={p.hasClone}
      error={check.state === 'invalid' && check.step === selected?.id ? check.message : undefined}
      onPick={onPickStep}
      onDuplicate={p.onDuplicate}
      onPatchStep={(id, patch) => {
        mutate((t) => updateStep(t, id, patch));
        const nextId = patch['id'];
        if (typeof nextId === 'string' && nextId !== '' && nextId !== id) onPickStep(nextId);
      }}
      onSetTransition={(id, outcome, target) => mutate((t) => setTransition(t, id, outcome, target))}
      onRemoveStep={(id) => editing.onDelete([id], [])}
      onPatchMeta={(patch) => mutate((t) => updateMeta(t, patch))}
      onScope={(scope) => onChange({ ...draft, scope, dirty: true })}
      onGate={(risk, field, value) => mutate((t) => updateGate(t, risk, field, value))}
    />
  );
};

const FlowWorkspace = (p: WorkspaceProps): ReactNode => {
  const { draft, shown } = p;
  const { template } = draft;
  const selected = template.steps.find((s) => s.id === p.stepId);
  const positions = useSessionLayout(p.layoutKey ?? shown?.id ?? template.id);
  const editing = useEditing(p, selected?.id, positions);
  return (
    <Stack gap="md">
      <FlowHeader
        name={template.name}
        description={template.description}
        templateId={shown?.id ?? template.id}
        clone={p.clone}
        checks={shown?.extensionChecks ?? []}
      />
      {/* Focusable by click alone, so the keys reach it after a click on the canvas background. */}
      <div className="flows-workspace" tabIndex={-1} onKeyDown={editing.onKeyDown}>
        <FlowTabs p={p} selected={selected?.id} positions={positions} editing={editing} />
        <WorkspacePanel p={p} selected={selected} editing={editing} />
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
  stale: boolean;
  onSyncDraft: (shown: FlowShowResult) => void;
  onReload: () => void;
}

/** Says that the shown flow changed on disk under a draft, with Reload. */
export const StaleNotice = ({ onReload }: { onReload: () => void }): ReactNode => (
  <Group gap="sm" mb="xs" role="status">
    <Text size="xs" c="red">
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
    onChange: p.onChange,
    layoutKey: p.layoutKey,
  };
  const draft = p.draft;
  const stale = draft !== null && draft.expect !== 'none' && p.stale;
  if (draft?.expect === 'none')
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
