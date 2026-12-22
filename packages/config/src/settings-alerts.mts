// Alerts: the repository's security alerts (alerts) and where the watcher sends notifications (notify).
import { EXTENSION_PROVIDER } from '@cedarloom/contracts/names';
import { ABSOLUTE, bool, type Effect, fields, inCode, isObject, isStrings, type Layer, type Layers, pattern, ruled, type Schema, strings, valuesIn } from './values.mts';

// Whether v is notify.command: a program by its absolute path and its arguments, run with no shell. The error for it never shows v,
// which may hold a webhook's secret.
export const isNotifyCommand = (v: unknown): v is string[] => isStrings(v) && (v as string[])[0]?.startsWith('/') === true;
// Whether v is notify.providers: notify providers of approved extensions, each <extension id>/<provider> once.
export const isNotifyProviders = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === 'string' && EXTENSION_PROVIDER.test(p)) && new Set(v).size === v.length;
export type AlertSettings = {
  // Whether the watcher reads the repository's security alerts, and whether it starts a fix flow run for a fixable one (else the
  // alert gets an owner issue as the others do).
  alerts: { enabled: boolean; fix: boolean };
};
export const ALERT_SOURCES = ['alerts.enabled', 'alerts.fix'];
export const ALERT_EFFECTS: Record<string, Effect[]> = { notify: ['security'] };

// What the form cannot state: a cloned repository switches nothing on.
export const alertErrors = (alerts: unknown, layer: Layer): string[] => (layer === 'project' && isObject(alerts)
  ? ['enabled', 'fix'].filter((key) => alerts[key] === true).map((key) => `alerts.${key}: a project config may only switch off; switch it on in the user or local config`) : []);

// An https URL with a path and nothing else: the path is the secret, as an ntfy topic name (https://docs.ntfy.sh/publish/) or a
// healthchecks.io ping URL is, so it travels encrypted. A bare `?` or `#`, which URL drops, and white space, which it trims, are refused too.
export function secretUrl(value: unknown): boolean {
  if (typeof value !== 'string' || /[?#\s\p{Cc}]/u.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && /[^/]/.test(url.pathname);
}
// What the form cannot state: the URLs, read as the sender parses them.
export function notifyErrors(notify: unknown): string[] {
  if (!isObject(notify)) return [];
  return [
    ...(notify['ntfy'] !== undefined && !secretUrl(notify['ntfy']) ? ['notify.ntfy: must be the https URL of an ntfy topic, as https://ntfy.sh/<topic>'] : []),
    ...(notify['heartbeat'] !== undefined && !secretUrl(notify['heartbeat']) ? ['notify.heartbeat: must be the https ping URL of a heartbeat check, as https://hc-ping.com/<uuid>'] : []),
  ];
}

export function resolveAlerts({ found }: Layers): AlertSettings {
  const switched = (keys: string[], fallback: boolean) => {
    const set = valuesIn(found, keys);
    return set.includes(false) ? false : set.includes(true) || fallback;
  };
  return { alerts: { enabled: switched(['alerts', 'enabled'], true), fix: switched(['alerts', 'fix'], false) } };
}

export const alertForms = (d: AlertSettings): Record<string, Schema> => ({
  alerts: fields({
    enabled: bool('false keeps the watcher from reading the repository\'s security alerts.', d.alerts.enabled),
    fix: bool('true lets the watcher start a fix flow run by itself for each fixable alert, which spends usage; false opens an owner issue for it instead, as for the other alerts.', d.alerts.fix),
  }, 'The watcher\'s security alerts.'),
  notify: fields({
    ntfy: inCode('the URL parser decides, and the error keeps the secret path out', pattern(/^https:\/\//, 'The https URL of an ntfy topic.')),
    heartbeat: inCode('as ntfy', pattern(/^https:\/\//, 'The https ping URL of a heartbeat check.')),
    command: ruled('must be a list of non-empty strings, the absolute path of the program first', { type: 'array', minItems: 1, prefixItems: [pattern(ABSOLUTE, 'The absolute path of the program.')], items: strings, description: 'A program and its arguments, run with no shell, that gets each notification as one JSON line on stdin.' }),
    providers: ruled('must be a list of <extension id>/<provider>, each once', { type: 'array', uniqueItems: true, items: pattern(EXTENSION_PROVIDER, 'A notify provider of an approved extension, as <extension id>/<provider>.'), description: 'Notify providers of approved extensions, each of which gets every notification.' }),
  }, 'Where the watcher sends notifications.'),
});
