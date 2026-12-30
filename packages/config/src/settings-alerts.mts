// Alerts: the repository's security alerts (alerts) and where the watcher sends notifications (notify).
import { EXTENSION_PROVIDER } from '@cedarloom/contracts/names';
import { CHATS } from '@cedarloom/contracts/notify';
import { SECRET_COMMAND, SECRET_FILE, secretSchema } from './settings-session.mts';
import { ABSOLUTE, bool, type Effect, fields, isStrings, lastOf, type Layers, named, pattern, ruled, type Schema, strings } from './values.mts';

// Whether v is notify.command: a program by its absolute path and its arguments, run with no shell. The error for it never shows v,
// which may hold a webhook's secret.
export const isNotifyCommand = (v: unknown): v is string[] => isStrings(v) && (v as string[])[0]?.startsWith('/') === true;
// Whether v is notify.providers: notify providers of approved extensions, each <extension id>/<provider> once.
export const isNotifyProviders = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === 'string' && EXTENSION_PROVIDER.test(p)) && new Set(v).size === v.length;
// What a chat of notify.chat must be. The error for it never shows the value, which may hold the address.
export const CHAT_RULE = `must be { "service": "<${CHATS.join(' | ')}>" } with "file": "<absolute path>" or "command": ["<absolute program>", "<arg>", ...], which name the chat's address and never hold it`;
export type AlertSettings = {
  // Whether the watcher reads the repository's security alerts; the alerts trigger (triggers.mts) says whether it starts a fix for one.
  alerts: { enabled: boolean };
};
export const ALERT_SOURCES = ['alerts.enabled'];
export const ALERT_EFFECTS: Record<string, Effect[]> = { notify: ['security'] };

export function resolveAlerts({ found }: Layers): AlertSettings {
  return { alerts: { enabled: lastOf(found, ['alerts', 'enabled'], true) } };
}

export const alertForms = (d: AlertSettings): Record<string, Schema> => ({
  alerts: named('Security alerts', fields({
    enabled: named('Read security alerts', bool('false keeps the watcher from reading the repository\'s security alerts.', d.alerts.enabled)),
  }, 'The watcher\'s security alerts; flow.triggers.alerts starts their fixes.')),
  notify: named('Where notifications go', fields({
    ntfy: named('Notify through ntfy', secretSchema('The https URL of an ntfy topic, which is a secret: a file that holds it or a command that prints it.')),
    chat: named('Chats to notify', { type: 'array', items: ruled(CHAT_RULE, {
      type: 'object', additionalProperties: false, required: ['service'], oneOf: [{ required: ['file'] }, { required: ['command'] }],
      properties: { service: { enum: [...CHATS], description: 'The chat service.' }, file: SECRET_FILE, command: SECRET_COMMAND },
    }), description: 'Chats that get every notification, each by its service and the https URL of its incoming webhook, which is a secret: a file that holds it or a command that prints it.' }),
    heartbeat: named('Heartbeat check address', secretSchema('The https ping URL of a heartbeat check, which is a secret: a file that holds it or a command that prints it.')),
    command: named('Program to notify with', ruled('must be a list of non-empty strings, the absolute path of the program first', { type: 'array', minItems: 1, prefixItems: [pattern(ABSOLUTE, 'The absolute path of the program.')], items: strings, description: 'A program and its arguments, run with no shell, that gets each notification as one JSON line on stdin.' })),
    providers: named('Extensions to notify with', ruled('must be a list of <extension id>/<provider>, each once', { type: 'array', uniqueItems: true, items: pattern(EXTENSION_PROVIDER, 'A notify provider of an approved extension, as <extension id>/<provider>.'), description: 'Notify providers of approved extensions, each of which gets every notification.' })),
  }, 'Where the watcher sends notifications.')),
});
