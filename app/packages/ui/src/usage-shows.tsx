import { shownPct, type UsageShows } from '@cedarloom/core';
import { SegmentedControl } from '@mantine/core';
import { type ReactNode, useSyncExternalStore } from 'react';
import { text } from './message.ts';

// A display preference of this browser, as the theme is.
const STORED = 'cedarloom.usage';
const changed = new Set<() => void>();

const stored = (): UsageShows => (localStorage.getItem(STORED) === 'left' ? 'left' : 'used');

// `storage` tells of a change in another tab, `changed` of one in this tab.
const subscribe = (listener: () => void): (() => void) => {
  changed.add(listener);
  addEventListener('storage', listener);
  return () => {
    changed.delete(listener);
    removeEventListener('storage', listener);
  };
};

/** Whether usage shows as the part used, the default, or the part left. */
export const useUsageShows = (): UsageShows => useSyncExternalStore(subscribe, stored, stored);

/**
 * A used percent in the words of the choice, "62% used" or "38% left", whole unless `digits` keeps decimals; "unknown"
 * where none was read.
 */
export const usageText = (used: number | null, shows: UsageShows, digits = 0): string =>
  used === null ? text('ui.usage.unknown') : text('ui.usage.share', { shows, pct: shownPct(used, shows, digits) });

/** The switch between the part used and the part left, for every usage the app shows. */
export const UsageSwitch = (): ReactNode => (
  <SegmentedControl<UsageShows>
    aria-label={text('ui.usage.switch')}
    className="usage-switch"
    fullWidth
    size="xs"
    // A label fading between the two themes' colors is below text contrast on the way.
    transitionDuration={0}
    value={useUsageShows()}
    data={(['used', 'left'] as const).map((shows) => ({ value: shows, label: text('ui.usage.shows', { shows }) }))}
    onChange={(shows) => {
      localStorage.setItem(STORED, shows);
      for (const listener of changed) listener();
    }}
  />
);
