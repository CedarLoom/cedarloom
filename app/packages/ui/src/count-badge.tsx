import './count-badge.css';
import type { ReactNode } from 'react';

// Counts show up to this, then this and a plus, so the badge keeps its width.
const CAP = 99;

const labelOf = (count: number): string => {
  if (count === 0) return '';
  return count > CAP ? `${String(CAP)}+` : String(count);
};

/** How many items wait, as a badge of fixed size that keeps its place while hidden at none. */
export const CountBadge = ({ count, decorative = false }: { count: number; decorative?: boolean }): ReactNode => (
  <span className="count-badge" data-empty={count === 0} aria-hidden={decorative || count === 0 || undefined}>
    {labelOf(count)}
  </span>
);
