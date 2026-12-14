import type { ReactNode } from 'react';
import { text } from './message.ts';

const STEP = 12;
const HEIGHT = 24;

/** Counts per day of the last days as a small line in `color`, named with each count, since the line carries no text. */
export const Sparkline = ({ days, color }: { days: readonly number[]; color: string }): ReactNode => {
  const top = Math.max(1, ...days);
  const points = days.map(
    (count, index) => `${String(index * STEP)},${String(HEIGHT - 2 - (count / top) * (HEIGHT - 4))}`,
  );
  return (
    <svg
      viewBox={`0 0 ${String((days.length - 1) * STEP)} ${String(HEIGHT)}`}
      width={(days.length - 1) * STEP}
      height={HEIGHT}
      role="img"
      aria-label={text('ui.home.trend', { days: days.length, counts: days.join(', ') })}
    >
      <polyline points={points.join(' ')} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
    </svg>
  );
};
