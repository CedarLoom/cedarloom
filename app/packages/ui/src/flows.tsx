import './flows.css';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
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
}

const REFRESH_MS = 60_000;
const CLOSED_MODAL: ModalState = { open: false, preview: null, error: null, busy: false };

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
  hasClone: boolean;
  onPickStep: (step: string) => void;
  onChange: (next: FlowDraft) => void;
}

const applyJson = (draft: FlowDraft, raw: string, onChange: (next: FlowDraft) => void): string | null => {
  const parsed = parseDefinitionJson(raw);
  if (!parsed.ok) return parsed.error;
  onChange({ ...draft, template: parsed.template, dirty: true });
  return null;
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

const FlowTabs = ({
  p,
  selected,
}: {
  p: WorkspaceProps;
  selected: FlowDraft['template']['steps'][number] | undefined;
}): ReactNode => {
  const { template, readOnly } = p.draft;
  const runsMap = runsByStep(p.runs, template.id);
  const diagram = (
    <FlowDiagram
      name={template.name}
      steps={template.steps}
      entry={template.entry}
      selectedId={selected?.id}
      checks={p.shown?.extensionChecks ?? []}
      runsMap={runsMap}
      onSelect={p.onPickStep}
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

const FlowWorkspace = (p: WorkspaceProps): ReactNode => {
  const { draft, shown, onChange, onPickStep } = p;
  const { template } = draft;
  const selected = template.steps.find((s) => s.id === p.stepId) ?? template.steps.find((s) => s.id === template.entry);
  const mutate = (fn: (t: FlowDraft['template']) => FlowDraft['template']): void =>
    onChange({ ...draft, template: fn(template), dirty: true });
  return (
    <Stack gap="md">
      <Stack gap={4}>
        <Text fw={600} size="lg">
          {template.name}
        </Text>
        <Text size="sm" c="dimmed">
          {template.description}
        </Text>
        <ExtensionChecks checks={shown?.extensionChecks ?? []} />
      </Stack>
      <div className="flows-workspace">
        <FlowTabs p={p} selected={selected} />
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

interface StageProps extends Omit<WorkspaceProps, 'draft' | 'shown' | 'hasClone'> {
  client: Api;
  clone: string | undefined;
  activeId: string | undefined;
  hasTemplates: boolean;
  draft: FlowDraft | null;
  onSyncDraft: (shown: FlowShowResult) => void;
}

const FlowStage = (p: StageProps): ReactNode => {
  const shared = {
    tab: p.tab,
    stepId: p.stepId,
    runs: p.runs,
    catalog: p.catalog,
    knownModels: p.knownModels,
    hasClone: p.clone !== undefined,
    onPickStep: p.onPickStep,
    onChange: p.onChange,
  };
  if (p.draft?.expect === 'none')
    return (
      <div className="flows-stage">
        <FlowWorkspace {...shared} draft={p.draft} shown={null} />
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
        {(shown) => {
          const current = p.draft?.expect === shown.planHash ? p.draft : draftFromShown(shown);
          return (
            <>
              <SyncShown shown={shown} onSync={p.onSyncDraft} />
              <FlowWorkspace {...shared} draft={current} shown={shown} />
            </>
          );
        }}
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

const useSaveModal = (client: Api, clone: string | undefined, onSaved: (id: string) => void) => {
  const queries = useQueryClient();
  const [modal, setModal] = useState<ModalState>(CLOSED_MODAL);
  const open = async (draft: FlowDraft | null): Promise<void> => {
    if (draft === null) return;
    setModal({ open: true, preview: null, error: null, busy: true });
    const res = await previewFlow(client, clone, draft);
    setModal({ open: true, preview: res.ok ? res.data : null, error: res.ok ? null : res.error, busy: false });
  };
  const save = async (draft: FlowDraft | null): Promise<void> => {
    if (draft === null) return;
    setModal((m) => ({ ...m, busy: true, error: null }));
    const res = await saveFlow(client, clone, draft);
    if (!res.ok) return setModal((m) => ({ ...m, busy: false, error: res.error }));
    setModal(CLOSED_MODAL);
    await queries.invalidateQueries({ queryKey: ['flows'] });
    onSaved(res.data.id);
  };
  return { modal, open, save, close: () => setModal((m) => ({ ...m, open: false })) };
};

const useFlowsBody = (props: BodyProps) => {
  const { client, search, templates, journal, onUpdate } = props;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draft, setDraft] = useState<FlowDraft | null>(null);
  const [lastShown, setLastShown] = useState<FlowShowResult | null>(null);
  const runs = dataOf(journal)?.runs ?? [];
  const valid = templates.filter((entry) => !('error' in entry));
  const activeId = valid.some((entry) => entry.id === search.id) ? search.id : valid[0]?.id;
  const matched = lastShown?.id === activeId ? lastShown : null;
  const current = draft ?? (matched === null ? null : draftFromShown(matched));
  const scope = search.clone === undefined ? 'user' : 'project';
  const saver = useSaveModal(client, search.clone, (savedId) => {
    setDraft(null);
    onUpdate({ id: savedId });
  });
  const onSyncDraft = useCallback(
    (shown: FlowShowResult): void =>
      setLastShown((prev) => (prev?.planHash === shown.planHash && prev.id === shown.id ? prev : shown)),
    [],
  );
  const onNew = (): void => {
    setDraft(newDraft(scope));
    onUpdate({ step: undefined });
  };
  const onDuplicate = (): void => {
    if (matched !== null) {
      setDraft(duplicateDraft(matched, scope));
      onUpdate({ step: undefined });
    }
  };
  const onSelect = (next: string): void => {
    setDraft(null);
    onUpdate({ id: next, step: undefined });
  };
  return {
    drawerOpen,
    setDrawerOpen,
    draft,
    setDraft,
    runs,
    activeId,
    matched,
    current,
    saver,
    onSyncDraft,
    onNew,
    onDuplicate,
    onSelect,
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
      onSave={() => void s.saver.save(s.current)}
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
          onSyncDraft={s.onSyncDraft}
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
