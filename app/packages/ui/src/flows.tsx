import './flows.css';
import { Box, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import { stepAt } from './flow-branches.ts';
import { type DraftCheck, useDraftCheck } from './flow-check.ts';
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
import { draftKey, dropSaved, NEW_CHAIN, NEW_FLOW, putDraftAt, useDrafts } from './flow-drafts.ts';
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
  entry: History<FlowDraft> | null,
  put: (next: History<FlowDraft>) => void,
  onMoved: (present: FlowDraft) => void,
): HistoryControls => {
  const move = (step: (history: History<FlowDraft>) => History<FlowDraft>) => (): void => {
    if (entry === null) return;
    const history = step(entry);
    put(history);
    onMoved(history.present);
  };
  return {
    canUndo: (entry?.past.length ?? 0) > 0,
    canRedo: (entry?.future.length ?? 0) > 0,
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
  {
    templates,
    matched,
    scope,
    step,
  }: {
    templates: FlowList['templates'];
    matched: FlowShowResult | null;
    scope: FlowDraft['scope'];
    step: string | undefined;
  },
  start: (next: FlowDraft, step?: string) => void,
) => ({
  onNew: () =>
    start(
      newDraft(
        scope,
        text('ui.flows.edit.custom-name'),
        text('ui.flows.edit.custom-description'),
        templates.map((entry) => entry.id),
      ),
    ),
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

// The chain the address names; a valid template of the owner's comes first, as every command takes it, and a project's never does.
const chainIdOf = ({ templates, chains, search }: BodyProps): string | undefined =>
  chainable(templates).some((entry) => entry.id === search.id)
    ? undefined
    : chains.find((entry) => entry.id === search.id)?.id;

// The chain page.
const useChain = (props: BodyProps): ChainPage =>
  useChainPage({
    client: props.client,
    clone: props.search.clone,
    searchId: props.search.id,
    id: chainIdOf(props),
    onSaved: (id) => props.onUpdate({ id, step: undefined }),
    onNewAt: (id) => props.onUpdate({ id, step: undefined }),
  });

// The template or saved chain the page shows, none for a new draft.
const shownIdOf = ({ chain, draft, activeId }: Shown): string | undefined => {
  if (chain.open) return chain.id === NEW_CHAIN ? undefined : chain.id;
  return draft?.expect === 'none' ? undefined : activeId;
};

interface Shown {
  chain: ChainPage;
  draft: FlowDraft | null;
  activeId: string | undefined;
}

// What the page does on a change of flow. A draft stays where it is; only what would write over a new one asks first.
const useSwitch = ({ search, onUpdate }: BodyProps, shown: Shown) => {
  const { chain, draft, activeId } = shown;
  const drafts = useDrafts(search.clone);
  const unsavedAt = (id: string) => drafts.changed.filter((one) => one.id === id);
  const [replaced, setReplaced] = useState(NEW_FLOW);
  const unsaved = useUnsaved({
    names: unsavedAt(replaced).map((one) => one.name),
    lossy: !drafts.kept && drafts.changed.length > 0,
    discard: () => putDraftAt(draftKey(search.clone, replaced), null),
  });
  const [waiting, setWaiting] = useState<(() => void) | null>(null);
  const { guard } = unsaved;
  // The question names the drafts of `replaced`, so it is asked once that is rendered.
  useEffect(() => {
    if (waiting === null) return;
    setWaiting(null);
    guard(waiting);
  }, [waiting, guard]);
  const replacing = (id: string, run: () => void): void => {
    setReplaced(id);
    setWaiting(() => run);
  };
  const startDraft = (next: FlowDraft, step?: string): void =>
    replacing(NEW_FLOW, () => {
      putDraftAt(draftKey(search.clone, NEW_FLOW), historyOf(next));
      onUpdate({ id: NEW_FLOW, step, tab: 'steps' });
    });
  return {
    unsaved,
    drafts,
    chain: {
      ...chain,
      onNew: () => replacing(NEW_CHAIN, chain.onNew),
      onDuplicate: () => replacing(NEW_CHAIN, chain.onDuplicate),
      clear: () => replacing(search.id ?? NEW_CHAIN, chain.clear),
    },
    startDraft,
    onSelect: (next: string): void => {
      if (next !== shownIdOf({ chain, draft, activeId })) onUpdate({ id: next, step: undefined });
    },
    /** Drops the draft of `id`, after the question, then runs `done`. */
    onDiscard: (id: string, done?: () => void): void =>
      replacing(id, () => {
        putDraftAt(draftKey(search.clone, id), null);
        if (id === NEW_FLOW || id === NEW_CHAIN) onUpdate({ id: undefined, step: undefined });
        done?.();
      }),
  };
};

// The template the page shows and its draft: the new one at its address, else the listed one's.
const useShownDraft = ({ search, templates, onUpdate }: BodyProps) => {
  const drafts = useDrafts(search.clone);
  const { lastShown, onSyncDraft } = useShownSync(search.clone);
  const listed = activeIdOf(templates, search.id);
  // A draft shows at its address also where no template is listed there: a new one's, or one of a flow deleted since.
  const held = search.id === undefined ? null : drafts.at<FlowDraft>(search.id);
  const activeId = held !== null && 'steps' in held.present.template ? search.id : listed;
  const matched = matchShown(lastShown, search.clone, activeId);
  const entry = activeId === undefined ? null : drafts.at<FlowDraft>(activeId);
  const draft = entry?.present ?? null;
  const current = draft ?? (matched === null ? null : draftFromShown(matched));
  const putEntry = (next: History<FlowDraft>): void => {
    if (activeId !== undefined) putDraftAt(draftKey(search.clone, activeId), next);
  };
  return {
    activeId,
    unlisted: activeId !== listed,
    matched,
    draft,
    current,
    onSyncDraft,
    stale: isDraftStale(draft, matched),
    setDraft: (next: FlowDraft): void => putEntry(record(entry ?? historyOf(current ?? next), next)),
    history: historyControls(entry, putEntry, dropMissingStep(search.step, onUpdate)),
  };
};

// Shows the saved flow while the page still shows what was saved.
const useTemplateSaver = ({ client, search, onUpdate }: BodyProps, activeId: string | undefined) => {
  const viewRef = useRef({ clone: search.clone, searchId: search.id });
  viewRef.current = { clone: search.clone, searchId: search.id };
  const [saved, setSaved] = useState<{ id: string; name: string } | null>(null);
  const saver = useSaveModal(client, search.clone, activeId, (savedId, savedDraft, owner, savedAt) => {
    setSaved({ id: savedId, name: savedDraft.template.name });
    if (savedAt !== undefined) dropSaved(draftKey(owner, savedAt), savedDraft);
    const cur = viewRef.current;
    if (cur.clone === owner && (cur.searchId ?? savedAt) === savedAt) onUpdate({ id: savedId });
  });
  return { ...saver, saved };
};

const useFlowsBody = (props: BodyProps) => {
  const { client, search, journal, onUpdate } = props;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const overview = dataOf(useAnswer(['overview'], () => client.GET('/api/overview')).answered);
  const stuckMinutes = useStuckMinutes(client);
  const now = useNow();
  const runs = withStuck(dataOf(journal)?.runs ?? [], { overview, stuckMinutes, now });
  const shown = useShownDraft(props);
  const { activeId, matched, draft } = shown;
  const saver = useTemplateSaver(props, activeId);
  const chain = useChain(props);
  const check = useDraftCheck(client, search.clone, chain.open ? null : draft);
  const shownAt = chain.open ? search.id : activeId;
  const deleter = useDeleteModal(client, search.clone, () => {
    if (shownAt !== undefined) putDraftAt(draftKey(search.clone, shownAt), null);
    onUpdate({ id: undefined, step: undefined });
  });
  const { startDraft, ...actions } = useSwitch(props, { chain, draft, activeId });
  return {
    ...shown,
    check,
    shownAt,
    drawerOpen,
    setDrawerOpen,
    runs,
    saver,
    deleter,
    onReload: (): void => actions.onDiscard(activeId ?? NEW_FLOW),
    ...startersOf(
      {
        templates: props.templates,
        matched,
        scope: search.clone === undefined ? 'user' : 'project',
        step: search.step,
      },
      startDraft,
    ),
    ...actions,
  };
};

// A save waits for a draft the check found no error in, or could not be asked about, as the save checks again.
const passes = (check: DraftCheck): boolean => check.state === 'valid' || (check.state === 'invalid' && check.unasked);

// What the line says of the shown flow beside whether it is changed: why Save waits, and that it was just saved.
const saveNotes = (s: ReturnType<typeof useFlowsBody>): { waits: string | null; saved: string | null } => ({
  waits: !s.chain.open && s.check.state === 'invalid' && !s.check.unasked ? s.check.message : null,
  saved:
    s.saver.saved !== null && s.saver.saved.id === s.shownAt
      ? text('ui.flows.saved.done', { name: s.saver.saved.name })
      : null,
});

// The line that says what is not saved, always there, so nothing moves when it changes.
const SavedLine = ({ s }: { s: ReturnType<typeof useFlowsBody> }): ReactNode => {
  const shown = s.shownAt;
  const own = s.drafts.changed.find((one) => one.id === shown);
  const others = s.drafts.changed.filter((one) => one.id !== shown);
  const navigate = useFlowsUpdate();
  // A button here goes away once it is used, so the line takes the focus.
  const line = useRef<HTMLDivElement>(null);
  const takeFocus = (): void => line.current?.focus({ preventScroll: true });
  const { waits, saved } = saveNotes(s);
  const noted = waits !== null || (own === undefined && saved !== null);
  return (
    <div ref={line} className="flows-saved" role="status" tabIndex={-1} data-note={noted || undefined}>
      <Text size="sm" fw={own === undefined ? undefined : 600}>
        {own === undefined
          ? (saved ?? text('ui.flows.saved.all'))
          : text(s.drafts.kept ? 'ui.flows.saved.not' : 'ui.flows.saved.window')}
      </Text>
      {waits !== null && (
        <Text size="sm" c="var(--cl-danger-text)">
          {text('ui.flows.saved.waits', { reason: waits })}
        </Text>
      )}
      {own !== undefined && (
        <Button size="compact-sm" variant="default" onClick={() => s.onDiscard(own.id, takeFocus)}>
          {text('ui.flows.unsaved.discard')}
        </Button>
      )}
      {others.map((one) => (
        <Button
          key={one.id}
          size="compact-sm"
          variant="subtle"
          onClick={() => {
            navigate({ id: one.id, step: undefined });
            takeFocus();
          }}
        >
          {text('ui.flows.saved.other', { name: one.name })}
        </Button>
      ))}
    </div>
  );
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
  // A chain has no preview.
  canSave: !chain.saving && passes(chain.check),
  onDuplicate: chain.onDuplicate,
  onDelete: deleter.actionFor('chain', chain.shown, chain.draft),
  onSave: chain.onSave,
});
const templateToolbar = (s: ReturnType<typeof useFlowsBody>) => ({
  gateCount: s.activeId === undefined ? 0 : openGateCount(s.runs, s.activeId),
  hasActive: s.activeId !== undefined,
  canDuplicate: s.matched !== null,
  saving: false,
  canSave: s.current !== null && !s.current.readOnly && s.current.dirty && passes(s.check),
  onDuplicate: s.onDuplicate,
  onDelete: s.deleter.actionFor('template', s.matched, s.draft),
  onSave: () => void s.saver.open(s.current),
});

// The flows a chain may link, without those a trigger's form wrote.
const linkable = (templates: BodyProps['templates']) => chainable(templates).filter((t) => !isStepFlow(t.id));

// A new draft shows once the address names it, in a panel of its own: it takes the focus that went with the panel before.
const useCopyFocus = (unlisted: boolean): void => {
  const before = useRef(unlisted);
  useEffect(() => {
    // Duplicate turns off on a copy, which drops its focus, at once or a frame later.
    const lost = document.activeElement === document.body || document.activeElement?.matches(':disabled');
    if (unlisted && !before.current && lost)
      document.querySelector<HTMLElement>('.flows-inspector')?.focus({ preventScroll: true });
    before.current = unlisted;
  }, [unlisted]);
};

const FlowsBody = (props: BodyProps): ReactNode => {
  const { client, watched, search, templates, journal, catalog, knownModels, onUpdate } = props;
  const s = useFlowsBody(props);
  useCopyFocus(s.unlisted);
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
            unlisted={s.unlisted}
            stale={s.stale}
            history={s.history}
            check={s.check}
            onDuplicate={s.onDuplicate}
            onSyncDraft={s.onSyncDraft}
            onReload={s.onReload}
            onChange={s.setDraft}
            onPickStep={(next) => onUpdate({ step: next })}
            onOpenStep={(step) => onUpdate({ step, tab: 'steps' })}
          />
        )}
      </div>
      <SavedLine s={s} />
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
