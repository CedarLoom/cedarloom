import './task-square.css';
import type { ReactNode } from 'react';
import type { TaskState } from './factory-map.ts';

/**
 * One task's state square, shared by the Home factory map (md: 14px), the Board matrix (sm: 12px) and legends (xs: 10px).
 * Each state carries a distinct shape or pattern as well as color; stuck work adds an outer ring.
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
  />
);
