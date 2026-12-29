// Thrown by close, before it writes anything, where the tracker's workflow offers no closing step that fits the reason; its message names
// the steps it offers, on one line.
export class NoClosingStep extends Error {}
