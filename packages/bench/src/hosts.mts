// The hosts a configuration names, with what the bench knows of each: a new one is its entry here, over scanned or a session of its own.
import type { Agent } from '@cedarloom/hosts/registry';
import { claude } from './claude.mts';
import { scanned } from './scanned.mts';
import { type BenchHost, usageOf } from './session.mts';

// The usage scan reads no Copilot session, so a run would spend tokens no cap stops and no line records.
const COPILOT = 'the bench cannot read the tokens of Copilot CLI';

export const BENCH_HOSTS: Record<Agent, BenchHost> = {
  claude,
  codex: scanned({ needsEffort: true }),
  antigravity: scanned(),
  opencode: scanned({ routed: true }),
  // Its session starts nothing: a flow step may still pick it, as one whose run rose to a higher risk class.
  copilot: { session: () => Promise.resolve({ tokens: usageOf({}), account: null, capped: false, timedOut: false, error: COPILOT, halt: true, calls: '', transcript: '', models: [] }), unread: COPILOT },
};
