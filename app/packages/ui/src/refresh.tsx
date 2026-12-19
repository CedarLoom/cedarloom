import { type ReactNode, useEffect, useState } from 'react';
import { Choice } from './choice.tsx';
import { text } from './message.ts';

const NAMES = ['off', '10s', '30s'] as const;
type Refresh = (typeof NAMES)[number];
const EVERY: Record<Refresh, number | null> = { off: null, '10s': 10_000, '30s': 30_000 };

/** How often a view reads again, null for never, and the select that sets it; a read in place keeps the rows where they are. */
export const useRefresh = (): { every: number | null; control: ReactNode } => {
  const [chosen, setChosen] = useState<Refresh>('30s');
  return {
    every: EVERY[chosen],
    control: (
      <Choice
        name={text('ui.refresh')}
        value={chosen}
        values={NAMES}
        label={(every) => text('ui.refresh.every', { every })}
        choose={setChosen}
      />
    ),
  };
};

/** The time now, read again every second. */
export const useSecond = (): number => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
};
