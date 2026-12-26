import './flows.css';
import { Box, Button, Group, Loader, Stack } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { stepAt } from './flow-branches.ts';
import { type ChainPage, useChainPage } from './flow-chain.ts';
import { ChainStage } from './flow-chain-stage.tsx';
import type { HistoryControls } from './flow-controls.tsx';
import {
  deleteFlow,
  draftFromShown,
  duplicateDraft,
  type FlowCatalog,
  type FlowDraft,
  type FlowPreview,
  type FlowShowResult,
  isShipped,
  type FlowUses,
  type KnownModels,
  newDraft,
  previewFlow,
  saveFlow,
} from './flow-draft.ts';
import { type History, historyOf, record, redo, undo } from './flow-history.ts';
import { openGateCount, withStuck } from './flow-runs.ts';
import { chainable, NeedsYouDrawer, TemplateList } from './flow-panels.tsx';
import { type DeleteTarget, FlowDeleteModal, FlowPreviewModal } from './flow-preview-modal.tsx';
import { type Answered, dataOf, Load, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { isStepFlow } from './trigger-step.ts';
import { useStuckMinutes } from './use-stuck-minutes.ts';
import { type FlowsSearch } from './view-search.ts';
import type { WatchedRepos } from './watched-repos.ts';
import { UnsavedModal, useUnsaved } from './flow-unsaved.tsx';
import { FlowStage } from './flow-workspace.tsx';
import { useNow } from './when.tsx';

export type RunList = components['schemas']['RunList'];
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
  const search = useSearch({ from: '/flows' });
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
            search: { ...search, clone: repo || undefined, id: undefined, step: undefined },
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
  /** Whether a chain is shown, which Save saves without a preview, and whether its save runs. */
  chain: boolean;
  saving: boolean;
  onNew: () => void;
  onNewChain: () => void;
  onDuplicate: () => void;
  /** Undefined where nothing can be deleted: a builtin flow, or a new draft not saved yet. */
  onDelete: (() => void) | undefined;
  /** Previews a template, or saves a chain. */
  onSave: () => void;
  onOpenDrawer: () => void;
}

const FlowsToolbar = (p: ToolbarProps): ReactNode => (
  <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
    <CloneSelect watched={p.watched} clone={p.clone} />
    <Group gap="xs" wrap="wrap">
      <Button variant="default" onClick={p.onNew}>
        {text('ui.flows.edit.new')}
      </Button>
      <Button variant="default" onClick={p.onNewChain}>
        {text('ui.flows.chain.new')}
      </Button>
      <Button variant="default" disabled={!p.canDuplicate} onClick={p.onDuplicate}>
        {text('ui.flows.edit.duplicate')}
      </Button>
      <Button variant="default" color="red" disabled={p.onDelete === undefined} onClick={p.onDelete}>
        {text('ui.flows.edit.delete')}
      </Button>
      {/* Focusable while it is off, so a save keeps the focus. */}
      <Button
        aria-disabled={!p.canSave}
        aria-busy={p.saving}
        {...(p.canSave ? { onClick: p.onSave } : { 'data-disabled': true })}
      >
        {/* Both labels in one place, so the toolbar keeps its width between a template and a chain. */}
        <span className="flows-either" data-busy={p.saving || undefined}>
          <span data-off={p.chain || undefined}>{text('ui.flows.edit.preview')}</span>
          <span data-off={!p.chain || undefined}>{text('ui.flows.edit.save')}</span>
          {p.saving && <Loader size="xs" aria-hidden />}
        </span>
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

interface DeleteState {
  target: (DeleteTarget & { clone: string | undefined }) | null;
  error: string | null;
  busy: boolean;
  /** What uses the target, null until it is read. */
  usedBy: FlowUses | null;
}
const CLOSED_DELETE: DeleteState = { target: null, error: null, busy: false, usedBy: null };

// Reads what uses a flow now: the shown answer may be older than a trigger or chain saved since.
const readUses = async (
  client: Api,
  { kind, id, clone }: NonNullable<DeleteState['target']>,
): Promise<Pick<DeleteState, 'usedBy' | 'error'>> => {
  const options = { params: { query: { id, ...cloneQuery(clone) } } };
  try {
    const { data, error } = await (kind === 'chain'
      ? client.GET('/api/flows/chain', options)
      : client.GET('/api/flows/show', options));
    return data === undefined ? { usedBy: null, error: refusalText(error) } : { usedBy: data.usedBy, error: null };
  } catch (error) {
    reportError(error);
    return { usedBy: null, error: refusalText(undefined) };
  }
};

// Delete names what uses the flow and asks first, then deletes the shown flow at the planHash it was shown with: one changed since is refused.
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
  const open = async (target: NonNullable<DeleteState['target']>): Promise<void> => {
    const token = ++tokenRef.current;
    setState({ ...CLOSED_DELETE, target });
    const read = await readUses(client, target);
    if (tokenRef.current === token) setState((s) => ({ ...s, ...read }));
  };
  const remove = async (): Promise<void> => {
    const { target } = state;
    if (target === null || state.busy || state.usedBy === null) return;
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
    // The delete action for the shown flow: none for a shipped one or a new draft.
    actionFor: (
      kind: DeleteTarget['kind'],
      shown: Pick<FlowShowResult, 'id' | 'layer' | 'planHash'> | null,
      draft: { expect: string } | null,
    ): (() => void) | undefined => {
      if (shown === null || isShipped(shown.layer) || draft?.expect === 'none') return undefined;
      const target = { kind, id: shown.id, layer: shown.layer, planHash: shown.planHash, clone };
      return () => void open(target);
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

// New starts an empty draft; Duplicate copies the shown template and keeps the selected step. A project template cannot name an extension's skill,
// so a copy of its flow is the user's.
const startersOf = (
  matched: FlowShowResult | null,
  scope: FlowDraft['scope'],
  step: string | undefined,
  start: (next: FlowDraft, step?: string) => void,
) => ({
  onNew: () => start(newDraft(scope, text('ui.flows.edit.custom-name'))),
  onDuplicate: () =>
    matched !== null &&
    start(
      duplicateDraft(
        matched,
        matched.layer === 'extension' ? 'user' : scope,
        text('ui.flows.edit.copy-name', { name: matched.template.name }),
      ),
      step,
    ),
});

// An undo or redo that takes away the selected step takes it out of the address too.
const dropMissingStep =
  (step: string | undefined, onUpdate: BodyProps['onUpdate']) =>
  (present: FlowDraft): void => {
    if (step !== undefined && stepAt(present.template, step) === undefined) onUpdate({ step: undefined });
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

// A new or duplicated draft starts its own history, in the view that edits it.
const startDraftWith =
  (
    clone: string | undefined,
    putDraft: (next: KeyedDraft) => void,
    onUpdate: BodyProps['onUpdate'],
    onStart: () => void,
  ): ((next: FlowDraft, step?: string) => void) =>
  (next, step) => {
    onStart();
    putDraft({ clone, templateId: undefined, history: historyOf(next) });
    onUpdate({ step, tab: 'steps' });
  };

// What the page shows now, for a save that answers later, and how a draft takes its place.
const useDraftView = (search: FlowsSearch, draft: FlowDraft | null, setKeyed: (next: KeyedDraft | null) => void) => {
  const viewRef = useRef({ clone: search.clone, searchId: search.id, draft });
  viewRef.current = { clone: search.clone, searchId: search.id, draft };
  const putDraft = (next: KeyedDraft | null, nextSearchId = viewRef.current.searchId): void => {
    viewRef.current = { ...viewRef.current, searchId: nextSearchId, draft: next?.history.present ?? null };
    setKeyed(next);
  };
  return { viewRef, putDraft };
};

// The chain the address names; a valid template of the owner's comes first, as every command takes it, and a project's never does.
const chainIdOf = ({ templates, chains, search }: BodyProps): string | undefined =>
  chainable(templates).some((entry) => entry.id === search.id)
    ? undefined
    : chains.find((entry) => entry.id === search.id)?.id;

// The chain page; a new template's draft shows in the place of the chain it was started from.
const useChain = (props: BodyProps, draft: FlowDraft | null, onStart: () => void): ChainPage =>
  useChainPage({
    client: props.client,
    clone: props.search.clone,
    searchId: props.search.id,
    id: draft?.expect === 'none' ? undefined : chainIdOf(props),
    onStart,
    onSaved: (id) => props.onUpdate({ id, step: undefined }),
  });

// The template or saved chain the page shows, none for a new draft.
const shownIdOf = ({ chain, draft, activeId }: Shown): string | undefined => {
  if (chain.open) return chain.id;
  return draft?.expect === 'none' ? undefined : activeId;
};

interface Shown {
  chain: ChainPage;
  draft: FlowDraft | null;
  activeId: string | undefined;
}

// What the page does that drops a draft, each after the question where that draft is not saved.
const useSwitch = (
  { search, templates, onUpdate }: BodyProps,
  shown: Shown,
  keyed: KeyedDraft | null,
  putDraft: ReturnType<typeof useDraftView>['putDraft'],
) => {
  const { chain, draft, activeId } = shown;
  const start = startDraftWith(search.clone, putDraft, onUpdate, chain.clear);
  const unsaved = useUnsaved({
    names: [keyed?.history.present, chain.held].flatMap((one) => (one?.dirty === true ? [one.template.name] : [])),
    // A new draft shows at any id, and a chain's is found again at its own.
    hides: (to) =>
      to.clone !== search.clone ||
      (draft?.dirty === true && draft.expect !== 'none' && activeIdOf(templates, to.id) !== activeId),
    discard: () => {
      putDraft(null);
      chain.clear();
    },
  });
  const { guard } = unsaved;
  return {
    unsaved,
    chain: {
      ...chain,
      onNew: () => guard(chain.onNew),
      onDuplicate: () => guard(chain.onDuplicate),
      clear: () => guard(chain.clear),
    },
    startDraft: (...args: Parameters<typeof start>) => guard(() => start(...args)),
    onSelect: (next: string): void => {
      if (next === shownIdOf(shown)) return;
      guard(() => {
        chain.clear();
        putDraft(null, next);
        onUpdate({ id: next, step: undefined });
      });
    },
    onReload: () => guard(() => putDraft(null)),
  };
};

const useFlowsBody = (props: BodyProps) => {
  const { client, search, templates, journal, onUpdate } = props;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [keyed, setKeyed] = useState<KeyedDraft | null>(null);
  const { lastShown, onSyncDraft } = useShownSync(search.clone);
  const overview = dataOf(useAnswer(['overview'], () => client.GET('/api/overview')).answered);
  const stuckMinutes = useStuckMinutes(client);
  const now = useNow();
  const runs = withStuck(dataOf(journal)?.runs ?? [], { overview, stuckMinutes, now });
  const activeId = activeIdOf(templates, search.id);
  const matched = matchShown(lastShown, search.clone, activeId);
  const entry = matchesKey(keyed, search.clone, activeId);
  const draft = entry?.history.present ?? null;
  const current = draft ?? (matched === null ? null : draftFromShown(matched));
  const { viewRef, putDraft } = useDraftView(search, draft, setKeyed);
  const saver = useSaveModal(client, search.clone, search.id, (savedId, savedDraft, owner, savedSearchId) => {
    setKeyed((prev) => (prev !== null && prev.history.present === savedDraft && prev.clone === owner ? null : prev));
    const cur = viewRef.current;
    if (cur.clone === owner && cur.searchId === savedSearchId && cur.draft === savedDraft) onUpdate({ id: savedId });
  });
  const dropDraft = (): void => putDraft(null);
  const chain = useChain(props, draft, dropDraft);
  const deleter = useDeleteModal(client, search.clone, () => {
    dropDraft();
    chain.clear();
    onUpdate({ id: undefined, step: undefined });
  });
  const { startDraft, ...actions } = useSwitch(props, { chain, draft, activeId }, keyed, putDraft);
  return {
    drawerOpen,
    setDrawerOpen,
    draft,
    setDraft: (next: FlowDraft): void => putDraft(edited(entry, { clone: search.clone, activeId, current }, next)),
    history: historyControls(entry, putDraft, dropMissingStep(search.step, onUpdate)),
    runs,
    activeId,
    matched,
    current,
    stale: isDraftStale(draft, matched),
    saver,
    deleter,
    onSyncDraft,
    ...startersOf(matched, search.clone === undefined ? 'user' : 'project', search.step, startDraft),
    ...actions,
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
      usedBy={s.deleter.state.usedBy}
      error={s.deleter.state.error}
      busy={s.deleter.state.busy}
      onClose={s.deleter.close}
      onDelete={() => void s.deleter.remove()}
    />
    <UnsavedModal {...s.unsaved} />
  </>
);

// What the toolbar does on the shown template, or on the shown chain.
const toolbarOf = (s: ReturnType<typeof useFlowsBody>) =>
  s.chain.open ? chainToolbar(s.chain, s.deleter) : templateToolbar(s);
const chainToolbar = (chain: ChainPage, deleter: ReturnType<typeof useDeleteModal>) => ({
  gateCount: 0,
  hasActive: false,
  canDuplicate: chain.draft !== null,
  saving: chain.saving,
  // A chain has no preview: it is saved once the loader found no error in it, or could not be asked, as the save checks again.
  canSave: !chain.saving && (chain.check.state === 'valid' || (chain.check.state === 'invalid' && chain.check.unasked)),
  onDuplicate: chain.onDuplicate,
  onDelete: deleter.actionFor('chain', chain.shown, chain.draft),
  onSave: chain.onSave,
});
const templateToolbar = (s: ReturnType<typeof useFlowsBody>) => ({
  gateCount: s.activeId === undefined ? 0 : openGateCount(s.runs, s.activeId),
  hasActive: s.activeId !== undefined,
  canDuplicate: s.matched !== null,
  saving: false,
  canSave: s.current !== null && !s.current.readOnly && s.current.dirty,
  onDuplicate: s.onDuplicate,
  onDelete: s.deleter.actionFor('template', s.matched, s.draft),
  onSave: () => void s.saver.open(s.current),
});

// The flows a chain may link, without those a trigger's form wrote.
const linkable = (templates: BodyProps['templates']) => chainable(templates).filter((t) => !isStepFlow(t.id));

const FlowsBody = (props: BodyProps): ReactNode => {
  const { client, watched, search, templates, journal, catalog, knownModels, onUpdate } = props;
  const s = useFlowsBody(props);
  return (
    <>
      <FlowsToolbar
        watched={watched}
        clone={search.clone}
        {...toolbarOf(s)}
        chain={s.chain.open}
        onNew={s.onNew}
        onNewChain={s.chain.onNew}
        onOpenDrawer={() => s.setDrawerOpen(true)}
      />
      <div className="flows-shell">
        <TemplateList templates={templates} chains={props.chains} selectedId={shownIdOf(s)} onSelect={s.onSelect} />
        {s.chain.open ? (
          <ChainStage client={client} page={s.chain} flows={linkable(templates)} runs={s.runs} clone={search.clone} />
        ) : (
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
            onOpenStep={(step) => onUpdate({ step, tab: 'steps' })}
          />
        )}
      </div>
      <FlowsOverlays client={client} journal={journal} s={s} />
    </>
  );
};

// Changes the search of the page in place, without a question, as what drops a draft asked before; picking a step leaves the page
// where it is scrolled to.
const useFlowsUpdate = (): ((patch: Partial<FlowsSearch>) => void) => {
  const navigate = useNavigate();
  const search = useSearch({ from: '/flows' });
  return (patch) =>
    void navigate({
      to: '/flows',
      search: { ...search, ...patch },
      replace: true,
      ignoreBlocker: true,
      resetScroll: !('step' in patch),
    });
};

/**
 * The `/flows` viewer and editor: lists builtin, user, project, and invalid templates, shows the flow on a canvas with
 * live runs and extension checks, edits drafts on the canvas, in the step panel and in the Definition tab with undo,
 * redo and a live check (keeping builtins read-only), saves atomically with `planHash` preview and confirmation, and deletes a
 * user or project template at its shown `planHash` after a confirmation that names what uses it. A flow chain opens here too, on
 * a page of its own flows (`ChainStage`).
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
