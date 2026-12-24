import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { text } from './message.ts';

/** The state of a commit's checks, or of one check. */
export const ChecksBadge = ({ checks }: { checks: string }): ReactNode => (
  <StatusBadge kind="checks" status={checks}>
    {text('ui.checks', { checks })}
  </StatusBadge>
);

/** The provider's merge state of a pull request, and its review decision where it needs one. */
export const MergeBadges = ({ mergeState, review }: { mergeState: string; review: string | null }): ReactNode => (
  <>
    <StatusBadge kind="merge" status={mergeState}>
      {text('ui.merge-state', { state: mergeState })}
    </StatusBadge>
    {review !== null && (
      <StatusBadge kind="review" status={review}>
        {text('ui.task.live.review', { review })}
      </StatusBadge>
    )}
  </>
);

/** Why a pull request waits for the owner. */
export const NeedsYou = ({ reason }: { reason: string }): ReactNode => (
  <>
    <StatusBadge kind="outcome" status="owner">
      {text('ui.pull.needs-you')}
    </StatusBadge>{' '}
    {reason}
  </>
);
