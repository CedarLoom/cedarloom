import './task-square.css';
import type { ReactNode } from 'react';
import type { TaskState } from './factory-map.ts';
import { text } from './message.ts';
import { type Shape, StateShape } from './state-shape.tsx';

const SHAPES: Record<TaskState, Shape> = {
  queued: 'ready',
  working: 'working',
  review: 'review',
  needs: 'needs',
  shipped: 'merged',
};

/**
 * One task's state shape, shared by the Home factory map (md: 14px), the Board matrix (sm: 12px) and legends (xs: 12px).
 * Stuck work shows the stuck shape instead of its state's.
 */
export const TaskSquare = ({
  state,
  size = 'md',
  stuck = false,
  dim = false,
  still = false,
}: {
  state: TaskState;
  size?: 'md' | 'sm' | 'xs';
  stuck?: boolean;
  dim?: boolean;
  still?: boolean;
}): ReactNode => (
  <span
    aria-hidden="true"
    className="task-square"
    data-state={state}
    data-size={size}
    data-stuck={stuck ? 'true' : undefined}
    data-dim={dim ? 'true' : undefined}
    data-static={still ? 'true' : 'false'}
  >
    <StateShape shape={stuck ? 'stuck' : SHAPES[state]} size={size === 'md' ? 14 : 12} />
  </span>
);

/** Segmented task filter bar shared by the Home factory map and Board matrix. */
export const FilterSegments = <F extends string>({
  options,
  value,
  needsCount,
  className,
  choose,
}: {
  options: readonly F[];
  value: F;
  needsCount: number;
  className: string;
  choose: (next: F) => void;
}): ReactNode => (
  <div className={className} role="group" aria-label={text('ui.factory.show')}>
    {options.map((option) => {
      const label = text('ui.factory.filter', { filter: option });
      const shown = option === 'needs' && needsCount > 0 ? `${label} ${String(needsCount)}` : label;
      return (
        <button
          key={option}
          type="button"
          className="filter-seg"
          aria-pressed={value === option}
          onClick={() => choose(option)}
        >
          {shown}
        </button>
      );
    })}
  </div>
);
