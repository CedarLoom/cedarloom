import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { type DraftCheck, useDraftCheck } from './flow-check.ts';
import { saveFlow, type SentDraft } from './flow-draft.ts';
import { type Asked, dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Refused, useRequest } from './request.ts';

type ChainShown = components['schemas']['FlowChainShow'];
export type ChainDocument = ChainShown['chain'];
/** A chain on its page: the shown one, or an unsaved change of it or a new one. */
type ChainDraft = SentDraft & { template: ChainDocument };

/** The most flows a chain runs. */
export const MAX_LINKS = 3;

const draftOf = (shown: ChainShown): ChainDraft => ({
  template: shown.chain,
  scope: 'user',
  expect: shown.planHash,
  readOnly: shown.layer !== 'user',
  dirty: false,
});

const newDraft = (template: ChainDocument): ChainDraft => ({
  template,
  scope: 'user',
  expect: 'none',
  readOnly: false,
  dirty: true,
});

/** The chain page's state and actions. */
export interface ChainPage {
  /** Whether the page shows a chain: a new draft, or the chain its address names. */
  open: boolean;
  /** The chain the address names, none under a new draft. */
  id: string | undefined;
  asked: Asked<ChainShown>;
  shown: ChainShown | null;
  draft: ChainDraft | null;
  /** The draft kept, also while the address names another flow. */
  held: ChainDraft | null;
  check: DraftCheck;
  /** Whether the saved chain changed while the draft was edited. */
  stale: boolean;
  saving: boolean;
  error: string | null;
  change: (patch: Partial<ChainDocument>) => void;
  onNew: () => void;
  onDuplicate: () => void;
  onSave: () => void;
  /** Drops the draft. */
  clear: () => void;
}

const blankChain = (): ChainDocument => ({
  schemaVersion: 1,
  id: 'custom-chain',
  name: text('ui.flows.chain.custom-name'),
  description: '',
  chain: [],
});

// The copy of a chain, its id within the 64 characters an id takes.
const copyOf = (template: ChainDocument): ChainDocument => ({
  ...template,
  id: `${template.id.replace(/^builtin\//, '').slice(0, 59)}-copy`,
  name: text('ui.flows.edit.copy-name', { name: template.name }),
});

// The draft of the shown address, which a link to one of its flows leaves and Back finds again.
const useKept = (clone: string | undefined, at: string | undefined) => {
  const [kept, setKept] = useState<{ clone: string | undefined; at: string | undefined; draft: ChainDraft } | null>(
    null,
  );
  return {
    held: kept?.draft ?? null,
    own: kept !== null && kept.clone === clone && kept.at === at ? kept.draft : null,
    keep: (draft: ChainDraft | null): void => setKept(draft === null ? null : { clone, at, draft }),
    // A draft changed since the save stays.
    drop: (saved: ChainDraft): void => setKept((prev) => (prev?.draft === saved ? null : prev)),
  };
};

// Saves the draft at the planHash it was opened with, then shows the saved chain while the draft is still the one shown.
const useChainSave = (
  client: Api,
  clone: string | undefined,
  { own, drop }: ReturnType<typeof useKept>,
  onSaved: (id: string) => void,
) => {
  const queries = useQueryClient();
  const current = useRef(own);
  current.current = own;
  // Sending until the saved chain is read again: an edit before that would expect the chain before the save.
  const request = useRequest(async (sent: ChainDraft) => {
    const saved = await saveFlow(client, clone, sent);
    if (!saved.ok) throw new Refused(saved.error);
    await queries.invalidateQueries({ queryKey: ['flows'] });
    const still = current.current === sent;
    drop(sent);
    if (still) onSaved(sent.template.id);
  });
  return { ...request, onSave: (): void => void (own !== null && request.send(own)) };
};

const useShownChain = (client: Api, clone: string | undefined, id: string | undefined) => {
  const { answered, again } = useAnswer(
    ['flows', 'chain', clone ?? null, id ?? null],
    id === undefined ? null : () => client.GET('/api/flows/chain', { params: { query: { id, ...cloneQuery(clone) } } }),
  );
  return { shown: id === undefined ? null : dataOf(answered), asked: { answered, again } };
};

const isStale = (own: ChainDraft | null, shown: ChainShown | null): boolean =>
  own !== null && own.expect !== 'none' && shown !== null && own.expect !== shown.planHash;

interface ChainPageOptions {
  client: Api;
  clone: string | undefined;
  /** The id in the address, a chain's or not. */
  searchId: string | undefined;
  /** The chain the address names, undefined where it names none. */
  id: string | undefined;
  /** Runs before a new or duplicated draft shows. */
  onStart: () => void;
  onSaved: (id: string) => void;
}

/** The chain the address names, if any, and its draft. */
export const useChainPage = ({ client, clone, searchId, id, onStart, onSaved }: ChainPageOptions): ChainPage => {
  const kept = useKept(clone, searchId);
  const { own } = kept;
  const { shown, asked } = useShownChain(client, clone, id);
  const draft = own ?? (shown === null ? null : draftOf(shown));
  const save = useChainSave(client, clone, kept, onSaved);
  const put = (next: ChainDraft | null): void => {
    save.reset();
    kept.keep(next);
  };
  const start = (template: ChainDocument): void => {
    onStart();
    put(newDraft(template));
  };
  const named = own?.expect === 'none' ? undefined : id;
  return {
    open: draft !== null || id !== undefined,
    id: named,
    asked,
    shown,
    draft,
    held: kept.held,
    check: useDraftCheck(client, clone, own),
    stale: !save.sending && isStale(own, shown),
    saving: save.sending,
    error: save.error,
    change: (patch) => {
      if (draft === null || save.sending) return;
      put({ ...draft, template: { ...draft.template, ...patch }, dirty: true });
    },
    onNew: () => start(blankChain()),
    onDuplicate: () => draft !== null && start(copyOf(draft.template)),
    onSave: save.onSave,
    clear: () => put(null),
  };
};
