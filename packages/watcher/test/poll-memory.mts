import type { Config, Memory, Poll } from '../src/common.mts';

// The memory of a watcher just started.
export const memory = (): Memory => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
// A whole poll of one repository's config: nothing begun, held or queued but what over gives.
export const pollOf = (cfg: Config, over: Partial<Poll> = {}): Poll => ({ ...memory(), begun: 0, cfg, configs: new Map(), logins: new Map(), runFiles: new Map(), jobs: [], caps: {}, takes: { claims: {}, runs: [], partial: false, unreadable: [], allUnreadable: false }, appBot: null, running: new Set(), waiting: new Map(), aside: new Map(), merging: new Set(), redWaits: new Set(), starts: [], hostWaits: new Set(), committed: new Map(), unguarded: new Map(), queued: new Map(), started: {}, handled: [], pulls: new Map(), serverPools: {}, ...over });
