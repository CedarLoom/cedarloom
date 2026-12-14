import { nameHash } from './name-hash.ts';

/** The color of the series at `index` among a chart's series; past the palette's six colors they repeat. */
export const chartColor = (index: number): string => `var(--cl-chart-${String((index % 6) + 1)})`;

// The hosts cedarloom drives, each on its own color; another host takes the color of its name's hash.
const HOSTS = ['claude', 'claude-code', 'codex', 'antigravity', 'opencode'];

/** A host's series color, by its name alone, so it keeps one color in every window and view. */
export const hostColor = (host: string): string => {
  const known = HOSTS.indexOf(host.toLowerCase());
  return chartColor(known === -1 ? nameHash(host) : known);
};
