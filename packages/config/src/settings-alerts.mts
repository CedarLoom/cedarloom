// Alerts: the repository's security alerts (alerts) and where the watcher sends notifications (notify).
import { EXTENSION_PROVIDER } from '@cedarloom/contracts/names';
import { ABSOLUTE, bool, type Effect, fields, isObject, isStrings, type Layer, type Layers, pattern, type Schema, strings, switchErrors, unknownKeys, valuesIn } from './values.mts';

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

export function alertErrors(alerts: unknown, prefix: string, layer: Layer, ignored?: string[]): string[] {
  if (alerts === undefined) return [];
  const inProject = layer === 'project';
  const found: string[] = [];
  const bad = unknownKeys(alerts, `${prefix}alerts`, ['enabled', 'fix'], ignored);
  if (bad.length || !isObject(alerts)) found.push(...bad);
  else found.push(...switchErrors(alerts['enabled'], `${prefix}alerts.enabled`, inProject), ...switchErrors(alerts['fix'], `${prefix}alerts.fix`, inProject));
  return found;
}

// An https URL with a path and nothing else: the path is the secret, as an ntfy topic name (https://docs.ntfy.sh/publish/) or a
// healthchecks.io ping URL is, so it travels encrypted. A bare `?` or `#`, which URL drops, and white space, which it trims, are refused too.
export function secretUrl(value: unknown): boolean {
  if (typeof value !== 'string' || /[?#\s\p{Cc}]/u.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && /[^/]/.test(url.pathname);
}
export function notifyErrors(notify: unknown): string[] {
  if (notify === undefined) return [];
  const found: string[] = [];
  const bad = unknownKeys(notify, 'notify', ['ntfy', 'heartbeat', 'command', 'providers']);
  if (bad.length || !isObject(notify)) found.push(...bad);
  else {
    if (notify['ntfy'] !== undefined && !secretUrl(notify['ntfy'])) found.push('notify.ntfy: must be the https URL of an ntfy topic, as https://ntfy.sh/<topic>');
    if (notify['heartbeat'] !== undefined && !secretUrl(notify['heartbeat'])) found.push('notify.heartbeat: must be the https ping URL of a heartbeat check, as https://hc-ping.com/<uuid>');
    if (notify['command'] !== undefined && !isNotifyCommand(notify['command'])) found.push('notify.command: must be a list of non-empty strings, the absolute path of the program first');
    if (notify['providers'] !== undefined && !isNotifyProviders(notify['providers'])) found.push('notify.providers: must be a list of <extension id>/<provider>, each once');
  }
  return found;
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
  notify: fields({ ntfy: pattern(/^https:\/\//, 'The https URL of an ntfy topic.'), heartbeat: pattern(/^https:\/\//, 'The https ping URL of a heartbeat check.'), command: { type: 'array', minItems: 1, prefixItems: [pattern(ABSOLUTE, 'The absolute path of the program.')], items: strings, description: 'A program and its arguments, run with no shell, that gets each notification as one JSON line on stdin.' }, providers: { type: 'array', uniqueItems: true, items: pattern(EXTENSION_PROVIDER, 'A notify provider of an approved extension, as <extension id>/<provider>.'), description: 'Notify providers of approved extensions, each of which gets every notification.' } }, 'Where the watcher sends notifications.'),
});
