// The outcomes a flow transition may name. No Node imports: the app's UI bundles this module.
export const TRANSITION_OUTCOMES = ['ok', 'fail', 'findings', 'approved', 'rejected', 'escalated', 'retry'] as const;
export type TransitionOutcome = (typeof TRANSITION_OUTCOMES)[number];
