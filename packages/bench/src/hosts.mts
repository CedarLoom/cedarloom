// The hosts a configuration names, with what the bench knows of each: a new one is its entry here, over scanned or a session of its own.
import type { Agent } from '@cedarloom/hosts/registry';
import { claude } from './claude.mts';
import { scanned } from './scanned.mts';
import type { BenchHost } from './session.mts';

export const BENCH_HOSTS: Record<Agent, BenchHost> = {
  claude,
  codex: scanned({ needsEffort: true }),
  antigravity: scanned(),
  opencode: scanned({ routed: true }),
  copilot: scanned(),
};
