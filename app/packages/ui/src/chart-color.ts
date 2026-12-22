import { KnownAgent } from '@cedarloom/core';
import { nameHash } from './name-hash.ts';

/** The color of the series at `index` among a chart's series; past the palette's six colors they repeat. */
export const chartColor = (index: number): string => `var(--cl-chart-${String((index % 6) + 1)})`;

// The agents cedarloom drives, each on its own color; another agent takes the color of its name's hash.
// claude-code, the name token records carry, takes the second color.
const AGENTS: readonly string[] = ['claude', 'claude-code', ...KnownAgent.exclude(['claude']).options];

/** An agent's series color, by its name alone, so it keeps one color in every window and view. */
export const agentColor = (agent: string): string => {
  const known = AGENTS.indexOf(agent.toLowerCase());
  return chartColor(known === -1 ? nameHash(agent) : known);
};
