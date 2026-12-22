// A check of cedarloom health (packages/monitor/src/health.mts), which the watcher files as issues and the mishap detectors record.
export type Status = 'ok' | 'warn' | 'fail' | 'unknown';
// since: when the check's status last changed, so an owner's mark of it holds until it changes; fix: what to do about it, for the checks whose cause CedarLoom can name.
export type Check = { id: string; area: string; status: Status; value: string | number | null; threshold: string | number | null; command: string; since: string; fix: string | null };

// The mishap cause of a health check, which the check's issue names so the weekly analysis leaves the cause to it.
export const healthSlug = (id: string) => `health-${id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 80).replace(/-$/, '');
