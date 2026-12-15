// The flow's limits per pull request (docs/watcher/follow-ups.md): followUps counted follow-ups, and conflictFollowUps conflict
// follow-up workers over every head of the default branch; past either the watcher hands the pull request to the owner.
export const FLOW = { followUps: 2, conflictFollowUps: 3 } as const;
