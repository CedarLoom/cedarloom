// The flow's limits per pull request (docs/watcher/follow-ups.md): followUps counted follow-ups, and conflictFollowUps conflict
// follow-up workers over every head of the default branch; past either the watcher hands the pull request to the owner.
// gates: the review depth per risk class (docs/review-loop.md): review, the reviews of the branch; fixRounds, the fix rounds after
// them; recheck, when a fix round's diff is reviewed again ('blocking': only after it fixed a Blocking finding; 'always'); spec,
// whether a spec with an acceptance table comes first; securityReview, whether a Claude reviewer adds the security review command.
export const FLOW = {
  followUps: 2,
  conflictFollowUps: 3,
  gates: {
    routine: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    elevated: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    critical: { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true },
  },
} as const;
export type Risk = keyof typeof FLOW.gates;
export const RISKS = Object.keys(FLOW.gates) as Risk[];
