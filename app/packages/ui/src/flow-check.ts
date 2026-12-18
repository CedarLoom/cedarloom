import { useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { type FlowDraft, validateFlow } from './flow-draft.ts';

/** Where the live check of a draft stands: not run, waiting for its answer, or that answer. */
export type DraftCheck =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'valid' }
  | { state: 'invalid'; message: string; step: string | undefined };

const IDLE: DraftCheck = { state: 'idle' };
const CHECKING: DraftCheck = { state: 'checking' };
// The pause after the last change before the draft goes to `cedarloom flow validate`.
const PAUSE_MS = 400;

/**
 * Checks a changed, editable draft with `POST /api/flows/validate` once editing pauses. A built-in or unchanged draft
 * is not checked, and an answer that comes back for an older draft is dropped.
 */
export const useDraftCheck = (client: Pick<Api, 'POST'>, clone: string | undefined, draft: FlowDraft): DraftCheck => {
  const live = !draft.readOnly && draft.dirty;
  const [answer, setAnswer] = useState<{ draft: FlowDraft; check: DraftCheck } | null>(null);
  useEffect(() => {
    if (!live) return undefined;
    let current = true;
    const timer = setTimeout(() => {
      void validateFlow(client, clone, draft).then((res) => {
        const check: DraftCheck = res.ok
          ? { state: 'valid' }
          : { state: 'invalid', message: res.error, step: res.step };
        if (current) setAnswer({ draft, check });
      });
    }, PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [client, clone, draft, live]);
  if (!live) return IDLE;
  return answer?.draft === draft ? answer.check : CHECKING;
};
