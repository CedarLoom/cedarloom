import { useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { type SentDraft, validateFlow } from './flow-draft.ts';
import { plainReason } from './flow-reason.ts';

/** Where the live check of a draft stands: not run, waiting for its answer, or that answer. */
export type DraftCheck =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'valid' }
  /** `unasked`: the check itself failed, which says nothing of the draft. */
  | { state: 'invalid'; message: string; step: string | undefined; unasked: boolean };

const IDLE: DraftCheck = { state: 'idle' };
const CHECKING: DraftCheck = { state: 'checking' };
// The pause after the last change before the draft goes to `cedarloom flow validate`.
const PAUSE_MS = 400;

/**
 * Checks a changed, editable draft with `POST /api/flows/validate` once editing pauses. A built-in or unchanged draft
 * is not checked, nor is none, and an answer that comes back for an older draft is dropped.
 */
export const useDraftCheck = (
  client: Pick<Api, 'POST'>,
  clone: string | undefined,
  draft: SentDraft | null,
): DraftCheck => {
  const live = draft !== null && !draft.readOnly && draft.dirty;
  const [answer, setAnswer] = useState<{ draft: SentDraft; check: DraftCheck } | null>(null);
  useEffect(() => {
    if (draft === null || !live) return undefined;
    let current = true;
    const timer = setTimeout(() => {
      void validateFlow(client, clone, draft).then((res) => {
        const check: DraftCheck = res.ok
          ? { state: 'valid' }
          : { state: 'invalid', message: res.error, step: res.step, unasked: res.code?.startsWith('flow.') !== true };
        if (!res.ok && res.reason !== undefined && check.state === 'invalid') {
          const plain = plainReason(res.reason, draft.template);
          Object.assign(check, { message: plain.message, step: res.step ?? plain.step });
        }
        if (current) setAnswer({ draft, check });
      });
    }, PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [client, clone, draft, live]);
  if (!live) return IDLE;
  return answer !== null && answer.draft === draft ? answer.check : CHECKING;
};
