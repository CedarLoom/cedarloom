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

/** One task's state shape on the Board. Stuck work shows the stuck shape instead of its state's. */
export const TaskSquare = ({ state, stuck = false }: { state: TaskState; stuck?: boolean }): ReactNode => (
  <span aria-hidden="true" className="task-square" data-state={state} data-stuck={stuck ? 'true' : undefined}>
    <StateShape shape={stuck ? 'stuck' : SHAPES[state]} size={12} />
  </span>
);

/** Segmented filter bar of Home; `counts` puts an option's count beside it. */
export const FilterSegments = <F extends string>({
  options,
  value,
  counts,
  className,
  choose,
}: {
  options: readonly F[];
  value: F;
  counts: Partial<Record<F, number>>;
  className: string;
  choose: (next: F) => void;
}): ReactNode => (
  <div className={className} role="group" aria-label={text('ui.factory.show')}>
    {options.map((option) => (
      <button
        key={option}
        type="button"
        className="filter-seg"
        aria-pressed={value === option}
        onClick={() => choose(option)}
      >
        {text('ui.factory.filter', { filter: option })}
        {counts[option] !== undefined && (
          <>
            {' '}
            <span className="filter-count">{counts[option]}</span>
          </>
        )}
      </button>
    ))}
  </div>
);
