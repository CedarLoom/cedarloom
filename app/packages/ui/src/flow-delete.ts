import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { deleteFlow, type FlowShowResult, type FlowUses, isShipped } from './flow-draft.ts';
import type { DeleteTarget } from './flow-preview-modal.tsx';
import { refusalText } from './load.tsx';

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
export const useDeleteModal = (client: Api, clone: string | undefined, onDeleted: () => void) => {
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
