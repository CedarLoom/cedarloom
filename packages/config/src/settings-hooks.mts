// Hooks: the services and scripts whose alerts become tickets (hooks), which the watcher's intake takes (packages/watcher/src/intake.mts).
import type { Secret } from '@cedarloom/contracts/session';
import { TRIGGER_NAME } from '@cedarloom/shared/run-files';
import { chatOf } from './settings-chat.mts';
import { SECRET_RULE } from './settings-session.mts';
import { ABSOLUTE, type Effect, entries, fields, keyed, type Layers, named, ownRule, pattern, REPOSITORY, ruled, type Schema, strings, whole } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// How a delivery proves its sender: Standard Webhooks, an HMAC-SHA256 of the raw body in the header hmac names, or the secret itself in
// the header token names.
export type HookCheck = { standard: true } | { hmac: string } | { token: string };
// title, link and alert: where in a delivery's JSON each stands, as data.event.title.
export type HookSource = HookCheck & { repo: string; secret: Secret; title: string; link?: string; alert?: string };
export type HookSettings = { hooks: { port: number; sources: Record<string, HookSource> } };

const PORT = { range: [1024, 65_535], default: 8790 } as const;
export const HOOK_NAME = TRIGGER_NAME;
export const HEADER = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
export const FIELD = /^[\w-]{1,64}(?:\.[\w-]{1,64}){0,15}$/;
export const HOOK_EFFECTS: Record<string, Effect[]> = { hooks: ['security'] };

export function resolveHooks({ user }: Layers): HookSettings {
  const set = user['hooks'] as Partial<HookSettings['hooks']> | undefined;
  return { hooks: { port: set?.port ?? PORT.default, sources: Object.fromEntries((entries(set?.sources ?? {}) as [string, HookSource][]).map(([name, source]) => [name, Object.fromEntries(entries(source)) as HookSource])) } };
}

// What the intake does by a user config, its hooks and chat, as text to tell a change by; empty where it has nothing to do.
export const intakeText = (doc: unknown): string => {
  const hooks = isObject(doc) ? doc['hooks'] : undefined, chat = chatOf(doc);
  const listens = isObject(hooks) && isObject(hooks['sources']) && entries(hooks['sources']).length > 0;
  return listens || entries(chat).length ? JSON.stringify([listens ? hooks : null, chat]) : '';
};

const FIELD_RULE = 'must be the place of a field in the JSON body, its keys joined by dots, as data.event.title';
const field = (title: string, description: string) => named(title, ruled(FIELD_RULE, pattern(FIELD, description)));
const header = (title: string, description: string) => named(title, ruled('must be the name of a header', pattern(HEADER, description)));
export const hookForms = (d: HookSettings): Record<string, Schema> => ({
  hooks: named('Tickets from alerts', fields({
    port: named('Port for alerts', whole(PORT.range, 'The port on 127.0.0.1 that takes deliveries, while a source is set.', d.hooks.port)),
    sources: named('Senders of alerts', keyed(HOOK_NAME, ownRule('must be an object with exactly one of standard, hmac and token', {
      ...fields({
        repo: named('Repository of its tickets', ruled('must be a repository as owner/repo', pattern(REPOSITORY, 'The repository whose tickets its alerts become, as owner/repo.'))),
        // One of these three, as fields beside the others, so the app's Settings page edits a sender as a row.
        standard: named('Standard Webhooks', ruled('must be true', { enum: [true], description: 'On: a delivery is signed as Standard Webhooks says.' })),
        hmac: header('Header of the signature', 'The header that holds the HMAC-SHA256 of the raw body in hex.'),
        token: header('Header of the token', 'The header that holds the secret itself.'),
        secret: named('Shared secret', ruled(SECRET_RULE, { type: 'object', additionalProperties: false, minProperties: 1, maxProperties: 1, properties: {
          file: named('File with the secret', pattern(ABSOLUTE, 'The absolute path of a file only you can read.')),
          command: named('Command that prints the secret', { type: 'array', minItems: 1, prefixItems: [pattern(ABSOLUTE, 'The absolute path of the program.')], items: strings, description: 'A program and its arguments, run with no shell, that prints the secret.' }),
        }, description: 'The secret shared with the sender: a file that holds it or a command that prints it.' })),
        title: field('Field of the title', 'Where the ticket\'s title stands in the JSON body.'),
        link: field('Field of the link', 'Where the alert\'s link stands in the JSON body.'),
        alert: field('Field that names the alert', 'What tells one alert from another in the JSON body; the link when unset, else the title.'),
      }, 'A sender of alerts.'),
      required: ['repo', 'secret', 'title'],
      // Each choice forbids the other two. A oneOf says the same, but its validator holds an assignment nothing reads, which code scanning reports.
      anyOf: [
        { required: ['standard'], properties: { hmac: { not: {} }, token: { not: {} } } },
        { required: ['hmac'], properties: { standard: { not: {} }, token: { not: {} } } },
        { required: ['token'], properties: { standard: { not: {} }, hmac: { not: {} } } },
      ],
    }), 'The senders of alerts, by name.')),
  }, 'Experimental. The services and scripts whose alerts the watcher files as tickets.')),
});
