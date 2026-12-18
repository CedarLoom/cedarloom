import { MeasureWindow } from '@cedarloom/core';
import type { ReactNode } from 'react';
import { Choice } from './choice.tsx';
import { text } from './message.ts';

// Each window reads as the Tasks view's period of the same length.
const PERIOD = { '7d': 'week', '30d': 'month', '90d': 'quarter' } as const satisfies Record<MeasureWindow, string>;

/** The window of a view of measures, which the server passes to cedarloom as `--since`. */
export const WindowPicker = ({
  value,
  choose,
}: {
  value: MeasureWindow;
  choose: (window: MeasureWindow) => void;
}): ReactNode => (
  <Choice
    name={text('ui.tasks.filter', { filter: 'window' })}
    value={value}
    values={MeasureWindow.options}
    label={(window) => text('ui.tasks.period', { period: PERIOD[window] })}
    choose={choose}
  />
);
