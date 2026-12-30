// The security alerts a repository provider reads (tracker.mts).

// The kinds of security alert, and an open alert of a kind: severity (low, medium, high, critical; null for none, as a code quality
// finding or a secret has); for a dependency alert the package, its ecosystem, the manifest that names it and the first patched
// version, else null; tool: the scanning tool that found it, null where the provider names none; createdAt: when it opened, an ISO time, null where the provider names none. Each value is the provider's text, unchecked.
export const ALERT_KINDS = ['dependabot', 'code-scanning', 'secret-scanning'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export type SecurityAlert = { number: number; severity: string | null; ecosystem: string | null; package: string | null; manifest: string | null; patched: string | null; tool: string | null; createdAt: string | null };
// The provider's own tool that opens a pull request for an alert (GitHub's Dependabot security updates) in a repository: on, off (or
// paused), or none for a provider without one. What it did for an alert: the code of its error, null for none, and its newest pull request,
// null for none.
export type AlertTool = 'on' | 'off' | 'none';
export type AlertUpdate = { error: string | null; pr: { number: number; state: 'open' | 'merged' | 'closed'; closedAt: string | null } | null };
