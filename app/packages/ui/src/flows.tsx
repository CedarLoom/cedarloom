import './flows.css';
import { Anchor, Box, Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import type { XYPosition } from '@xyflow/react';
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { useDraftCheck } from './flow-check.ts';
import type { HistoryControls } from './flow-controls.tsx';
import { FlowDiagram } from './flow-diagram.tsx';
import {
  addStep,
  deleteFlow,
  draftFromShown,
  duplicateDraft,
  type FlowCatalog,
  type FlowDraft,
  type FlowPreview,
  type FlowShowResult,
  type FlowTemplate,
  type KnownModels,
  newDraft,
  nextStepId,
  parseDefinitionJson,
  previewFlow,
  removeStep,
  saveFlow,
  setTransition,
  updateGate,
  updateMeta,
  updateStep,
} from './flow-draft.ts';
import { type History, historyOf, record, redo, undo } from './flow-history.ts';
import { FlowInspector, STEP_ID_FIELD } from './flow-inspector.tsx';
import { openGateCount, runsByStep } from './flow-layout.ts';
import { DefinitionPanel, ExtensionChecks, NeedsYouDrawer, TemplateList } from './flow-panels.tsx';
import { FlowDeleteModal, FlowPreviewModal } from './flow-preview-modal.tsx';
import { type Answered, dataOf, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { FLOWS_TABS, type FlowsSearch } from './view-search.ts';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';

type RunList = components['schemas']['RunList'];
type FlowList = components['schemas']['FlowList'];
interface ModalState {
  open: boolean;
  preview: FlowPreview | null;
  error: string | null;
  busy: boolean;
  draft: FlowDraft | null;
  clone: string | undefined;
  searchId: string | undefined;
}

const REFRESH_MS = 60_000;
const CLOSED_MODAL: ModalState = {
  open: false,
  preview: null,
  error: null,
  busy: false,
  draft: null,
  clone: undefined,
  searchId: undefined,
};

const CloneSelect = ({ watched, clone }: { watched: WatchedRepos; clone: string | undefined }): ReactNode => {
  const navigate = useNavigate();
  const names = (dataOf(watched.answered)?.repos ?? []).filter((r) => r.clone !== null).map((r) => r.repo);
  const current = names.find((r) => r.toLowerCase() === clone?.toLowerCase()) ?? clone ?? '';
  const options = ['', ...(current === '' || names.includes(current) ? names : [current, ...names])];
  return (
    <Box maw={320}>
      <Choice
        name={text('ui.settings.clone')}
        value={current}
        values={options}
        label={(repo) => repo || text('ui.settings.clone-none')}
        choose={(repo) =>
          void navigate({
            to: '/flows',
            search: (prev: FlowsSearch) => ({ ...prev, clone: repo || undefined, id: undefined, step: undefined }),
          })
        }
      />
    </Box>
  );
};

interface ToolbarProps {
  watched: WatchedRepos;
  clone: string | undefined;
  gateCount: number;
  hasActive: boolean;
  canDuplicate: boolean;
  canSave: boolean;
  onNew: () => void;
  onDuplicate: () => void;
  /** Undefined where nothing can be deleted: a builtin template, or a new draft not saved yet. */
  onDelete: (() => void) | undefined;
  onPreview: () => void;
  onOpenDrawer: () => void;
}

const FlowsToolbar = (p: ToolbarProps): ReactNode => (
  <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
    <CloneSelect watched={p.watched} clone={p.clone} />
    <Group gap="xs" wrap="wrap">
      <Button variant="default" onClick={p.onNew}>
        {text('ui.flows.edit.new')}
      </Button>
      <Button variant="default" disabled={!p.canDuplicate} onClick={p.onDuplicate}>
        {text('ui.flows.edit.duplicate')}
      </Button>
      <Button variant="default" color="red" disabled={p.onDelete === undefined} onClick={p.onDelete}>
        {text('ui.flows.edit.delete')}
      </Button>
      <Button disabled={!p.canSave} onClick={p.onPreview}>
        {text('ui.flows.edit.preview')}
      </Button>
      <Button
        variant={p.gateCount > 0 ? 'filled' : 'default'}
        className="flows-needs-btn"
        disabled={!p.hasActive}
        onClick={p.onOpenDrawer}
        rightSection={<span className="flows-count">{p.gateCount}</span>}
      >
        {text('ui.flows.needs-you')}
      </Button>
    </Group>
  </Group>
);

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

const FlowHeader = ({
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

const StaleNotice = ({ onReload }: { onReload: () => void }): ReactNode => (
  <Group gap="sm" mb="xs" role="status">
    <Text size="xs" c="red">
      {text('ui.flows.edit.stale-notice')}
    </Text>
    <Button size="compact-xs" variant="default" onClick={onReload}>
      {text('ui.flows.edit.reload')}
    </Button>
  </Group>
);

const FlowStage = (p: StageProps): ReactNode => {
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

interface BodyProps {
  client: Api;
  watched: WatchedRepos;
  search: FlowsSearch;
  templates: FlowList['templates'];
  chains: NonNullable<FlowList['chains']>;
  journal: Answered<RunList>;
  catalog: FlowCatalog | null;
  knownModels: KnownModels;
  onUpdate: (patch: Partial<FlowsSearch>) => void;
}

type OnFlowSaved = (id: string, draft: FlowDraft, owner: string | undefined, savedSearchId: string | undefined) => void;

const modalOf = (
  draft: FlowDraft,
  clone: string | undefined,
  searchId: string | undefined,
  state: { preview: FlowPreview | null; error: string | null; busy: boolean },
): ModalState => ({ open: true, draft, clone, searchId, ...state });

const useSaveModal = (client: Api, clone: string | undefined, searchId: string | undefined, onSaved: OnFlowSaved) => {
  const queries = useQueryClient();
  const [modal, setModal] = useState<ModalState>(CLOSED_MODAL);
  const tokenRef = useRef(0);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    tokenRef.current += 1;
    setModal(CLOSED_MODAL);
  }, [clone]);
  const loadPreview = async (draft: FlowDraft, owner: string | undefined, ownerSearchId: string | undefined) => {
    const token = ++tokenRef.current;
    setModal(modalOf(draft, owner, ownerSearchId, { preview: null, error: null, busy: true }));
    const res = await previewFlow(client, owner, draft);
    if (tokenRef.current !== token) return;
    setModal(
      modalOf(draft, owner, ownerSearchId, {
        preview: res.ok ? res.data : null,
        error: res.ok ? null : res.error,
        busy: false,
      }),
    );
  };
  const save = async (): Promise<void> => {
    const { draft, clone: owner, searchId: ownerSearchId } = modal;
    if (draft === null || modal.busy) return;
    const token = ++tokenRef.current;
    setModal((m) => ({ ...m, busy: true, error: null }));
    const res = await saveFlow(client, owner, draft);
    if (!res.ok) {
      if (tokenRef.current === token) setModal((m) => ({ ...m, busy: false, error: res.error }));
      return;
    }
    if (tokenRef.current === token) setModal(CLOSED_MODAL);
    await queries.invalidateQueries({ queryKey: ['flows'] });
    if (tokenRef.current === token) onSavedRef.current(res.data.id, draft, owner, ownerSearchId);
  };
  return {
    modal,
    open: (draft: FlowDraft | null) => (draft === null ? Promise.resolve() : loadPreview(draft, clone, searchId)),
    retry: () =>
      modal.draft === null || modal.busy ? Promise.resolve() : loadPreview(modal.draft, modal.clone, modal.searchId),
    save,
    close: () => {
      tokenRef.current += 1;
      setModal(CLOSED_MODAL);
    },
  };
};

interface DeleteTarget {
  id: string;
  layer: 'user' | 'project';
  planHash: string;
  clone: string | undefined;
}
interface DeleteState {
  target: DeleteTarget | null;
  error: string | null;
  busy: boolean;
}
const CLOSED_DELETE: DeleteState = { target: null, error: null, busy: false };

// Delete asks first, then deletes the shown template at the planHash it was shown with: a template changed since is refused.
// onDeleted runs only while the clone it was opened in is still shown.
const useDeleteModal = (client: Api, clone: string | undefined, onDeleted: () => void) => {
  const queries = useQueryClient();
  const [state, setState] = useState<DeleteState>(CLOSED_DELETE);
  const tokenRef = useRef(0);
  const onDeletedRef = useRef(onDeleted);
  onDeletedRef.current = onDeleted;
  useEffect(() => {
    tokenRef.current += 1;
    setState(CLOSED_DELETE);
  }, [clone]);
  const remove = async (): Promise<void> => {
    const { target } = state;
    if (target === null || state.busy) return;
    const token = ++tokenRef.current;
    setState((s) => ({ ...s, busy: true, error: null }));
    const res = await deleteFlow(client, target.clone, target);
    if (!res.ok) {
      if (tokenRef.current === token) setState((s) => ({ ...s, busy: false, error: res.error }));
      // A stale planHash: the shown template is read again, so the next Delete asks with the current one.
      if (res.code === 'flow.conflict') await queries.invalidateQueries({ queryKey: ['flows'] });
      return;
    }
    if (tokenRef.current === token) setState(CLOSED_DELETE);
    await queries.invalidateQueries({ queryKey: ['flows'] });
    if (tokenRef.current === token) onDeletedRef.current();
  };
  return {
    state,
    // The delete action for the shown template: none for a builtin one or a new draft.
    actionFor: (shown: FlowShowResult | null, draft: FlowDraft | null): (() => void) | undefined => {
      if (shown === null || shown.layer === 'builtin' || draft?.expect === 'none') return undefined;
      const { id, layer, planHash } = shown;
      return () => setState({ target: { id, layer, planHash, clone }, error: null, busy: false });
    },
    remove,
    close: (): void => {
      tokenRef.current += 1;
      setState(CLOSED_DELETE);
    },
  };
};

interface KeyedDraft {
  clone: string | undefined;
  templateId: string | undefined;
  history: History<FlowDraft>;
  /** Set on a started (new or duplicated) draft. */
  layoutKey?: string;
}

const matchesKey = (
  entry: KeyedDraft | null,
  clone: string | undefined,
  activeId: string | undefined,
): KeyedDraft | null => {
  if (entry === null || entry.clone !== clone) return null;
  return entry.history.present.expect === 'none' || entry.templateId === activeId ? entry : null;
};

const isDraftStale = (draft: FlowDraft | null, matched: FlowShowResult | null): boolean =>
  draft !== null && draft.dirty && matched !== null && draft.expect !== 'none' && draft.expect !== matched.planHash;

const useShownSync = (clone: string | undefined) => {
  const [lastShown, setLastShown] = useState<{ clone: string | undefined; shown: FlowShowResult } | null>(null);
  const onSyncDraft = useCallback(
    (shown: FlowShowResult): void =>
      setLastShown((prev) =>
        prev !== null && prev.clone === clone && prev.shown.planHash === shown.planHash && prev.shown.id === shown.id
          ? prev
          : { clone, shown },
      ),
    [clone],
  );
  return { lastShown, onSyncDraft };
};

const matchShown = (
  entry: { clone: string | undefined; shown: FlowShowResult } | null,
  clone: string | undefined,
  activeId: string | undefined,
): FlowShowResult | null =>
  entry !== null && entry.clone === clone && entry.shown.id === activeId ? entry.shown : null;

const historyControls = (
  entry: KeyedDraft | null,
  put: (next: KeyedDraft) => void,
  onMoved: (present: FlowDraft) => void,
): HistoryControls => {
  const move = (step: (history: History<FlowDraft>) => History<FlowDraft>) => (): void => {
    if (entry === null) return;
    const history = step(entry.history);
    put({ ...entry, history });
    onMoved(history.present);
  };
  return {
    canUndo: (entry?.history.past.length ?? 0) > 0,
    canRedo: (entry?.history.future.length ?? 0) > 0,
    onUndo: move(undo),
    onRedo: move(redo),
  };
};

const activeIdOf = (templates: FlowList['templates'], id: string | undefined): string | undefined => {
  const valid = templates.filter((entry) => !('error' in entry));
  return valid.some((entry) => entry.id === id) ? id : valid[0]?.id;
};

// New starts an empty draft; Duplicate copies the shown template and keeps the selected step.
const startersOf = (
  matched: FlowShowResult | null,
  scope: FlowDraft['scope'],
  step: string | undefined,
  start: (next: FlowDraft, step?: string) => void,
) => ({
  onNew: () => start(newDraft(scope, text('ui.flows.edit.custom-name'))),
  onDuplicate: () =>
    matched !== null &&
    start(duplicateDraft(matched, scope, text('ui.flows.edit.copy-name', { name: matched.template.name })), step),
});

// An undo or redo that takes away the selected step takes it out of the address too.
const dropMissingStep =
  (step: string | undefined, onUpdate: BodyProps['onUpdate']) =>
  (present: FlowDraft): void => {
    if (step !== undefined && !present.template.steps.some((s) => s.id === step)) onUpdate({ step: undefined });
  };

// The draft entry after one edit: the edit joins the entry's history, or starts one from the shown template.
const edited = (
  entry: KeyedDraft | null,
  at: { clone: string | undefined; activeId: string | undefined; current: FlowDraft | null },
  next: FlowDraft,
): KeyedDraft => ({
  ...entry,
  clone: at.clone,
  templateId: entry?.templateId ?? at.activeId,
  history: record(entry?.history ?? historyOf(at.current ?? next), next),
});

// A new or duplicated draft starts its own history and its own session layout.
const useStartDraft = (
  clone: string | undefined,
  putDraft: (next: KeyedDraft) => void,
  onUpdate: BodyProps['onUpdate'],
): ((next: FlowDraft, step?: string) => void) => {
  const started = useRef(0);
  return (next, step) => {
    started.current += 1;
    putDraft({ clone, templateId: undefined, history: historyOf(next), layoutKey: `draft-${String(started.current)}` });
    onUpdate({ step });
  };
};

const useFlowsBody = (props: BodyProps) => {
  const { client, search, templates, journal, onUpdate } = props;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [keyed, setKeyed] = useState<KeyedDraft | null>(null);
  const { lastShown, onSyncDraft } = useShownSync(search.clone);
  const runs = dataOf(journal)?.runs ?? [];
  const activeId = activeIdOf(templates, search.id);
  const matched = matchShown(lastShown, search.clone, activeId);
  const entry = matchesKey(keyed, search.clone, activeId);
  const draft = entry?.history.present ?? null;
  const current = draft ?? (matched === null ? null : draftFromShown(matched));
  const viewRef = useRef({ clone: search.clone, searchId: search.id, draft });
  viewRef.current = { clone: search.clone, searchId: search.id, draft };
  const putDraft = (next: KeyedDraft | null, nextSearchId = viewRef.current.searchId): void => {
    viewRef.current = { ...viewRef.current, searchId: nextSearchId, draft: next?.history.present ?? null };
    setKeyed(next);
  };
  const saver = useSaveModal(client, search.clone, search.id, (savedId, savedDraft, owner, savedSearchId) => {
    setKeyed((prev) => (prev !== null && prev.history.present === savedDraft && prev.clone === owner ? null : prev));
    const cur = viewRef.current;
    if (cur.clone === owner && cur.searchId === savedSearchId && cur.draft === savedDraft) onUpdate({ id: savedId });
  });
  const deleter = useDeleteModal(client, search.clone, () => {
    putDraft(null);
    onUpdate({ id: undefined, step: undefined });
  });
  const startDraft = useStartDraft(search.clone, putDraft, onUpdate);
  return {
    drawerOpen,
    setDrawerOpen,
    draft,
    setDraft: (next: FlowDraft): void => putDraft(edited(entry, { clone: search.clone, activeId, current }, next)),
    history: historyControls(entry, putDraft, dropMissingStep(search.step, onUpdate)),
    layoutKey: entry?.layoutKey,
    runs,
    activeId,
    matched,
    current,
    stale: isDraftStale(draft, matched),
    saver,
    deleter,
    onSyncDraft,
    ...startersOf(matched, search.clone === undefined ? 'user' : 'project', search.step, startDraft),
    onSelect: (next: string) => {
      putDraft(null, next);
      onUpdate({ id: next, step: undefined });
    },
    onReload: () => putDraft(null),
  };
};

const FlowsOverlays = ({
  client,
  journal,
  s,
}: {
  client: Api;
  journal: Answered<RunList>;
  s: ReturnType<typeof useFlowsBody>;
}): ReactNode => (
  <>
    <NeedsYouDrawer
      client={client}
      opened={s.drawerOpen}
      onClose={() => s.setDrawerOpen(false)}
      templateId={s.activeId}
      answered={journal}
    />
    <FlowPreviewModal
      opened={s.saver.modal.open}
      preview={s.saver.modal.preview}
      error={s.saver.modal.error}
      busy={s.saver.modal.busy}
      onClose={s.saver.close}
      onRetry={() => void s.saver.retry()}
      onSave={() => void s.saver.save()}
    />
    <FlowDeleteModal
      target={s.deleter.state.target}
      error={s.deleter.state.error}
      busy={s.deleter.state.busy}
      onClose={s.deleter.close}
      onDelete={() => void s.deleter.remove()}
    />
  </>
);

const FlowsBody = (props: BodyProps): ReactNode => {
  const { client, watched, search, templates, journal, catalog, knownModels, onUpdate } = props;
  const s = useFlowsBody(props);
  return (
    <>
      <FlowsToolbar
        watched={watched}
        clone={search.clone}
        gateCount={s.activeId === undefined ? 0 : openGateCount(s.runs, s.activeId)}
        hasActive={s.activeId !== undefined}
        canDuplicate={s.matched !== null}
        canSave={s.current !== null && !s.current.readOnly && s.current.dirty}
        onNew={s.onNew}
        onDuplicate={s.onDuplicate}
        onDelete={s.deleter.actionFor(s.matched, s.draft)}
        onPreview={() => void s.saver.open(s.current)}
        onOpenDrawer={() => s.setDrawerOpen(true)}
      />
      <div className="flows-shell">
        <TemplateList
          templates={templates}
          chains={props.chains}
          selectedId={s.draft?.expect === 'none' ? undefined : s.activeId}
          onSelect={s.onSelect}
        />
        <FlowStage
          client={client}
          clone={search.clone}
          activeId={s.activeId}
          hasTemplates={templates.length > 0}
          tab={search.tab}
          stepId={search.step}
          runs={s.runs}
          catalog={catalog}
          knownModels={knownModels}
          draft={s.draft}
          stale={s.stale}
          history={s.history}
          onDuplicate={s.onDuplicate}
          onSyncDraft={s.onSyncDraft}
          onReload={s.onReload}
          onChange={s.setDraft}
          onPickStep={(next) => onUpdate({ step: next })}
          layoutKey={s.layoutKey}
        />
      </div>
      <FlowsOverlays client={client} journal={journal} s={s} />
    </>
  );
};

// Changes the search of the page in place; picking a step leaves the page where it is scrolled to.
const useFlowsUpdate = (): ((patch: Partial<FlowsSearch>) => void) => {
  const navigate = useNavigate();
  return (patch) =>
    void navigate({
      to: '/flows',
      search: (prev: FlowsSearch) => ({ ...prev, ...patch }),
      replace: true,
      resetScroll: !('step' in patch),
    });
};

/**
 * The `/flows` viewer and editor: lists builtin, user, project, and invalid templates, shows the flow on a canvas with
 * live runs and extension checks, edits drafts on the canvas, in the step panel and in the Definition tab with undo,
 * redo and a live check (keeping builtins read-only), saves atomically with `planHash` preview and confirmation, and deletes a
 * user or project template at its shown `planHash` after a confirmation.
 */
export const FlowsView = ({
  client,
  watched,
  search,
}: {
  client: Api;
  watched: WatchedRepos;
  search: FlowsSearch;
}): ReactNode => {
  const onUpdate = useFlowsUpdate();
  const journal = useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS).answered;
  const catalog = dataOf(
    useAnswer(
      ['flows', 'catalog', search.clone ?? null],
      () => client.GET('/api/flows/catalog', { params: { query: cloneQuery(search.clone) } }),
      REFRESH_MS,
    ).answered,
  );
  const agents = dataOf(
    useAnswer(
      configKey('agents', search.clone),
      () => client.GET('/api/agents', { params: { query: cloneQuery(search.clone) } }),
      REFRESH_MS,
    ).answered,
  );
  return (
    <Stack gap="md">
      <Load
        queryKey={['flows', 'list', search.clone ?? null]}
        request={() => client.GET('/api/flows', { params: { query: cloneQuery(search.clone) } })}
      >
        {({ templates, chains }) => (
          <FlowsBody
            client={client}
            watched={watched}
            search={search}
            templates={templates}
            chains={chains ?? []}
            journal={journal}
            catalog={catalog}
            knownModels={agents?.knownModels ?? {}}
            onUpdate={onUpdate}
          />
        )}
      </Load>
    </Stack>
  );
};
