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
 * One task's state shape in the Board matrix and its legend. Stuck work shows the stuck shape instead of its state's.
 */
export const TaskSquare = ({
  state,
  stuck = false,
  dim = false,
  still = false,
}: {
  state: TaskState;
  stuck?: boolean;
  dim?: boolean;
  still?: boolean;
}): ReactNode => (
  <span
    aria-hidden="true"
    className="task-square"
    data-state={state}
    data-stuck={stuck ? 'true' : undefined}
    data-dim={dim ? 'true' : undefined}
    data-static={still ? 'true' : 'false'}
  >
    <StateShape shape={stuck ? 'stuck' : SHAPES[state]} size={12} />
  </span>
);

/** Segmented filter bar of Home and the Board matrix; `counts` puts each option's count beside it. */
export const FilterSegments = <F extends string>({
  options,
  value,
  needsCount = 0,
  counts,
  className,
  choose,
}: {
  options: readonly F[];
  value: F;
  needsCount?: number;
  counts?: Record<F, number>;
  className: string;
  choose: (next: F) => void;
}): ReactNode => (
  <div className={className} role="group" aria-label={text('ui.factory.show')}>
    {options.map((option) => {
      const label = text('ui.factory.filter', { filter: option });
      const count = counts?.[option] ?? (option === 'needs' && needsCount > 0 ? needsCount : null);
      return (
        <button
          key={option}
          type="button"
          className="filter-seg"
          aria-pressed={value === option}
          onClick={() => choose(option)}
        >
          {count === null ? label : `${label} ${String(count)}`}
        </button>
      );
    })}
  </div>
);
