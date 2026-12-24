// Output of cswap 1.7 (`schemaVersion` 1) for the tests, with example addresses.

/** `cswap list --json`: account 1 active with its own limit, 2 needing a new sign-in, 3 off, 4 without a reading. */
export const LIST = JSON.stringify({
  schemaVersion: 1,
  activeAccountNumber: 1,
  accounts: [
    {
      number: 1,
      email: 'work@example.com',
      active: true,
      usageStatus: 'ok',
      threshold: 80,
      usage: {
        fiveHour: { pct: 42, resetsAt: '2026-12-17T12:00:00+00:00' },
        sevenDay: { pct: 61.5, resetsAt: '2026-12-20T08:00:00+00:00' },
        scoped: [],
      },
    },
    {
      number: 2,
      email: 'personal@example.com',
      active: false,
      usageStatus: 'relogin_required',
      threshold: null,
      loginExpiresAt: '2026-12-01T09:00:00Z',
      usage: null,
    },
    {
      number: 3,
      email: 'lab@example.com',
      active: false,
      disabled: true,
      usageStatus: 'ok',
      threshold: null,
      loginExpiresAt: '2027-01-30T09:00:00Z',
      usage: {
        fiveHour: { pct: 0, resetsAt: null },
        sevenDay: { pct: 9, resetsAt: '2026-12-21T08:00:00+00:00' },
        scoped: [],
      },
    },
    {
      number: 4,
      email: 'spare@example.com',
      active: false,
      usageStatus: 'token_expired',
      threshold: null,
      usage: null,
    },
  ],
});

/** `cswap switch N --json` that switched to account `to`. */
export const switched = (to: number): string =>
  JSON.stringify({
    schemaVersion: 1,
    switched: true,
    from: { number: 1, email: 'work@example.com' },
    to: { number: to, email: 'lab@example.com' },
    message: `Switched to Account-${to}`,
  });

/** `cswap switch N --json` that did not switch, with this `reason` and destination account `to`. */
export const notSwitched = (to: number, reason: string, message: string): string =>
  JSON.stringify({
    schemaVersion: 1,
    switched: false,
    from: { number: to, email: 'spare@example.com' },
    to: { number: to, email: 'spare@example.com' },
    reason,
    message,
  });

/** `cswap list --json` with one healthy account whose stored login expires at `loginExpiresAt`. */
export const expiringList = (loginExpiresAt: string): string =>
  JSON.stringify({
    schemaVersion: 1,
    activeAccountNumber: 1,
    accounts: [{ number: 1, email: 'work@example.com', active: true, usageStatus: 'ok', threshold: 80, loginExpiresAt, usage: null }],
  });
