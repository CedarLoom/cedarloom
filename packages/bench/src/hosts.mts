// The hosts a configuration names, with what the bench knows of each: a new one is its entry here, over scanned or a session of its own.
import type { Agent } from '@cedarloom/hosts/registry';
import { claude } from './claude.mts';
import { scanned } from './scanned.mts';
import { type BenchHost, usageOf } from './session.mts';

// The bench reads no tokens of a Copilot or OpenCode session, so a run would spend some no cap stops and no line records. An unread host's
// session starts nothing: a flow step may still pick it, as one whose run rose to a higher risk class.
const unread = (program: string): Pick<BenchHost, 'session' | 'unread'> => {
  const why = `the bench cannot read the tokens of ${program}`;
  return { session: () => Promise.resolve({ tokens: usageOf({}), account: null, capped: false, timedOut: false, error: why, halt: true, calls: '', transcript: '', models: [], unmeasured: true, refused: null, asked: null }), unread: why };
};

export const BENCH_HOSTS: Record<Agent, BenchHost> = {
  claude,
  codex: scanned({ needsEffort: true }),
  antigravity: scanned(),
  opencode: unread('OpenCode'),
  copilot: unread('Copilot CLI'),
};
