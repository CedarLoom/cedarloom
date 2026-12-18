import './flows.css';
import { Anchor, Box, Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import type { XYPosition } from '@xyflow/react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { FlowDiagram } from './flow-diagram.tsx';
import {
  addStep,
  draftFromShown,
  duplicateDraft,
  type FlowCatalog,
  type FlowDraft,
  type FlowPreview,
  type FlowShowResult,
  type KnownModels,
  newDraft,
  parseDefinitionJson,
  previewFlow,
  removeStep,
  saveFlow,
  setTransition,
  updateGate,
  updateMeta,
  updateStep,
} from './flow-draft.ts';
import { FlowInspector } from './flow-inspector.tsx';
import { openGateCount, runsByStep } from './flow-layout.ts';
import { DefinitionPanel, ExtensionChecks, NeedsYouDrawer, StepSelection, TemplateList } from './flow-panels.tsx';
import { FlowPreviewModal } from './flow-preview-modal.tsx';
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

const nextStepId = (steps: readonly { id: string }[]): string => {
  const used = new Set(steps.map((s) => s.id));
  let index = steps.length + 1;
  while (used.has(`step-${String(index)}`)) index++;
  return `step-${String(index)}`;
};

interface WorkspaceProps {
  draft: FlowDraft;
  shown: FlowShowResult | null;
  tab: FlowsSearch['tab'];
  stepId: string | undefined;
  runs: RunList['runs'];
  catalog: FlowCatalog | null;
  knownModels: KnownModels;
  clone: string | undefined;
  hasClone: boolean;
  onPickStep: (step: string) => void;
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

const selectionPanel = (
  p: WorkspaceProps,
  selected: FlowDraft['template']['steps'][number] | undefined,
  runsMap: ReadonlyMap<string, RunList['runs']>,
): ReactNode => {
  const checks = p.shown?.extensionChecks ?? [];
  const resolved = selected === undefined ? undefined : p.shown?.resolvedSteps?.find((r) => r.step === selected.id);
  const activeRuns = selected === undefined ? [] : (runsMap.get(selected.id) ?? []);
  return (
    <StepSelection
      step={selected}
      resolved={resolved}
      resolveError={p.shown?.resolveError ?? null}
      checks={checks}
      runs={activeRuns}
    />
  );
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

const FlowTabs = ({
  p,
  selected,
  positions,
}: {
  p: WorkspaceProps;
  selected: FlowDraft['template']['steps'][number] | undefined;
  positions: SessionLayout;
}): ReactNode => {
  const { template, readOnly } = p.draft;
  const runsMap = runsByStep(p.runs, p.shown?.id ?? template.id);
  const mutate = (fn: (t: FlowDraft['template']) => FlowDraft['template']): void => {
    const next = fn(template);
    if (next !== template) p.onChange({ ...p.draft, template: next, dirty: true });
  };
  const diagram = (
    <FlowDiagram
      key={positions.key}
      name={template.name}
      steps={template.steps}
      entry={template.entry}
      selectedId={selected?.id}
      checks={p.shown?.extensionChecks ?? []}
      runsMap={runsMap}
      readOnly={readOnly}
      moved={positions.moved}
      onMove={positions.onMove}
      onResetLayout={positions.onReset}
      onSelect={p.onPickStep}
      onConnect={(fromId, outcome, toId) => mutate((t) => setTransition(t, fromId, outcome, toId))}
      onDisconnect={(fromId, outcome) => mutate((t) => setTransition(t, fromId, outcome, ''))}
    />
  );
  const definition = (
    <DefinitionPanel template={template} readOnly={readOnly} onApply={(raw) => applyJson(p.draft, raw, p.onChange)} />
  );
  const selection = selectionPanel(p, selected, runsMap);
  return (
    <ViewTabs
      tabs={FLOWS_TABS}
      tab={p.tab}
      name={(one) => text('ui.flows.tab', { tab: one })}
      panels={{ diagram, definition, selection }}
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
              search={{ template: templateId, ...(clone === undefined ? {} : { clone }) }}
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

const FlowWorkspace = (p: WorkspaceProps): ReactNode => {
  const { draft, shown, onChange, onPickStep } = p;
  const { template } = draft;
  const selected = template.steps.find((s) => s.id === p.stepId) ?? template.steps.find((s) => s.id === template.entry);
  const mutate = (fn: (t: FlowDraft['template']) => FlowDraft['template']): void =>
    onChange({ ...draft, template: fn(template), dirty: true });
  const positions = useSessionLayout(draft.expect === 'none' ? 'draft' : (shown?.id ?? template.id));
  return (
    <Stack gap="md">
      <FlowHeader
        name={template.name}
        description={template.description}
        templateId={shown?.id ?? template.id}
        clone={p.clone}
        checks={shown?.extensionChecks ?? []}
      />
      <div className="flows-workspace">
        <FlowTabs p={p} selected={selected} positions={positions} />
        <FlowInspector
          draft={draft}
          step={selected}
          catalog={p.catalog}
          knownModels={p.knownModels}
          hasClone={p.hasClone}
          onPatchStep={(id, patch) => {
            mutate((t) => updateStep(t, id, patch));
            const nextId = patch['id'];
            if (typeof nextId === 'string' && nextId !== '' && nextId !== id) onPickStep(nextId);
          }}
          onSetTransition={(id, outcome, target) => mutate((t) => setTransition(t, id, outcome, target))}
          onAddStep={() => {
            const id = nextStepId(template.steps);
            mutate((t) => addStep(t, id));
            onPickStep(id);
          }}
          onRemoveStep={(id) => mutate((t) => removeStep(t, id))}
          onPatchMeta={(patch) => mutate((t) => updateMeta(t, patch))}
          onScope={(scope) => onChange({ ...draft, scope, dirty: true })}
          onGate={(risk, field, value) => mutate((t) => updateGate(t, risk, field, value))}
        />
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
    tab: p.tab,
    stepId: p.stepId,
    runs: p.runs,
    catalog: p.catalog,
    knownModels: p.knownModels,
    clone: p.clone,
    hasClone: p.clone !== undefined,
    onPickStep: p.onPickStep,
    onChange: p.onChange,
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

interface KeyedDraft {
  clone: string | undefined;
  templateId: string | undefined;
  draft: FlowDraft;
}

const matchesKey = (
  entry: KeyedDraft | null,
  clone: string | undefined,
  activeId: string | undefined,
): FlowDraft | null => {
  if (entry === null || entry.clone !== clone) return null;
  return entry.draft.expect === 'none' || entry.templateId === activeId ? entry.draft : null;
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

const useFlowsBody = (props: BodyProps) => {
  const { client, search, templates, journal, onUpdate } = props;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [keyed, setKeyed] = useState<KeyedDraft | null>(null);
  const { lastShown, onSyncDraft } = useShownSync(search.clone);
  const runs = dataOf(journal)?.runs ?? [];
  const valid = templates.filter((entry) => !('error' in entry));
  const activeId = valid.some((entry) => entry.id === search.id) ? search.id : valid[0]?.id;
  const matched = matchShown(lastShown, search.clone, activeId);
  const draft = matchesKey(keyed, search.clone, activeId);
  const scope = search.clone === undefined ? 'user' : 'project';
  const viewRef = useRef({ clone: search.clone, searchId: search.id, draft });
  viewRef.current = { clone: search.clone, searchId: search.id, draft };
  const putDraft = (next: KeyedDraft | null, nextSearchId = viewRef.current.searchId): void => {
    viewRef.current = { ...viewRef.current, searchId: nextSearchId, draft: next?.draft ?? null };
    setKeyed(next);
  };
  const saver = useSaveModal(client, search.clone, search.id, (savedId, savedDraft, owner, savedSearchId) => {
    setKeyed((prev) => (prev !== null && prev.draft === savedDraft && prev.clone === owner ? null : prev));
    const cur = viewRef.current;
    if (cur.clone === owner && cur.searchId === savedSearchId && cur.draft === savedDraft) onUpdate({ id: savedId });
  });
  const startDraft = (next: FlowDraft): void => {
    putDraft({ clone: search.clone, templateId: undefined, draft: next });
    onUpdate({ step: undefined });
  };
  return {
    drawerOpen,
    setDrawerOpen,
    draft,
    setDraft: (next: FlowDraft): void => putDraft({ clone: search.clone, templateId: activeId, draft: next }),
    runs,
    activeId,
    matched,
    current: draft ?? (matched === null ? null : draftFromShown(matched)),
    stale: isDraftStale(draft, matched),
    saver,
    onSyncDraft,
    onNew: () => startDraft(newDraft(scope, text('ui.flows.edit.custom-name'))),
    onDuplicate: () =>
      matched &&
      startDraft(duplicateDraft(matched, scope, text('ui.flows.edit.copy-name', { name: matched.template.name }))),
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
  </>
);

const FlowsBody = (props: BodyProps): ReactNode => {
  const { client, watched, search, templates, journal, catalog, knownModels, onUpdate } = props;
  const s = useFlowsBody(props);
  const canSave = s.current !== null && !s.current.readOnly && s.current.dirty;
  return (
    <>
      <FlowsToolbar
        watched={watched}
        clone={search.clone}
        gateCount={s.activeId === undefined ? 0 : openGateCount(s.runs, s.activeId)}
        hasActive={s.activeId !== undefined}
        canDuplicate={s.matched !== null}
        canSave={canSave}
        onNew={s.onNew}
        onDuplicate={s.onDuplicate}
        onPreview={() => void s.saver.open(s.current)}
        onOpenDrawer={() => s.setDrawerOpen(true)}
      />
      <div className="flows-shell">
        <TemplateList
          templates={templates}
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
          onSyncDraft={s.onSyncDraft}
          onReload={s.onReload}
          onChange={s.setDraft}
          onPickStep={(next) => onUpdate({ step: next })}
        />
      </div>
      <FlowsOverlays client={client} journal={journal} s={s} />
    </>
  );
};

/**
 * The `/flows` viewer and structured editor: lists builtin, user, project, and invalid templates, shows an accessible
 * SVG DAG diagram with live run tiles and extension checks, allows editing drafts via the inspector and JSON tab
 * (keeping builtins read-only), and saves atomically with `planHash` preview and confirmation.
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
  const navigate = useNavigate();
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
  const onUpdate = (patch: Partial<FlowsSearch>): void =>
    void navigate({ to: '/flows', search: (prev: FlowsSearch) => ({ ...prev, ...patch }), replace: true });
  return (
    <Stack gap="md">
      <Load
        queryKey={['flows', 'list', search.clone ?? null]}
        request={() => client.GET('/api/flows', { params: { query: cloneQuery(search.clone) } })}
      >
        {({ templates }) => (
          <FlowsBody
            client={client}
            watched={watched}
            search={search}
            templates={templates}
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
