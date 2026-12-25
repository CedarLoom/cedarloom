import type { JsonValue, SchemaNode } from '@cedarloom/core';
import { compiled } from './setting-draft.ts';

/** Where a token or key is read from: a file, a command that prints it, or an app that mints it. */
export type TokenBy = 'file' | 'command' | 'app';

/** The schemas of the sources a token or key takes; `app` is null for one that no app mints. */
export interface TokenForms {
  file: SchemaNode;
  command: SchemaNode;
  app: { client: SchemaNode; key: TokenForms } | null;
}

/** What is entered for a token or key: the source picked, '' for none, and the text of each one's fields. */
export interface TokenDraft {
  by: TokenBy | '';
  file: string;
  /** The program and its arguments, one on each line. */
  command: string;
  client: string;
  /** The private key of an app; null until an app is picked. */
  key: TokenDraft | null;
}

/** The fields of a token or key before a source is picked. */
export const NO_TOKEN: TokenDraft = { by: '', file: '', command: '', client: '', key: null };

const leaves = (node: SchemaNode): SchemaNode[] => node.anyOf?.flatMap(leaves) ?? [node];

// The schemas of an app's fields, null for any but a client ID and a key with sources of its own.
const appOf = ({ properties: { client, key } = {} }: SchemaNode): TokenForms['app'] => {
  const forms = key === undefined ? null : tokenOf(key);
  return client?.type === 'string' && forms !== null ? { client, key: forms } : null;
};

/** The sources a setting's schema takes where each of its forms is an object of only a file, a command or an app; else null. */
export const tokenOf = (node: SchemaNode): TokenForms | null => {
  const forms = leaves(node).map(({ properties }) => Object.entries(properties ?? {}));
  const only = new Map(forms.flatMap((entries) => (entries.length === 1 ? entries : [])));
  const [file, command, minted] = [only.get('file'), only.get('command'), only.get('app')];
  if (file?.type !== 'string' || command?.type !== 'array' || command.items?.type !== 'string') return null;
  const app = minted === undefined ? null : appOf(minted);
  return forms.length === (app === null ? 2 : 3) ? { file, command, app } : null;
};

const isObject = (value: JsonValue | undefined): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: JsonValue | undefined): string => (typeof value === 'string' ? value : '');

// shortcut: an argument that holds a line break or is blank cannot be entered and takes the JSON control, until a command needs one.
const argumentsOf = (command: string): string[] => command.split('\n').filter((line) => line.trim() !== '');

/** What the fields start with for a source the scope holds, empty for none; null for one the fields cannot hold as it is. */
export const tokenDraftOf = (value: JsonValue | undefined): TokenDraft | null => {
  if (!isObject(value)) return NO_TOKEN;
  const { file, command, app } = value;
  if (file !== undefined) return { ...NO_TOKEN, by: 'file', file: textOf(file) };
  if (Array.isArray(command)) {
    const lines = command.map(textOf).join('\n');
    return JSON.stringify(argumentsOf(lines)) === JSON.stringify(command)
      ? { ...NO_TOKEN, by: 'command', command: lines }
      : null;
  }
  if (!isObject(app)) return NO_TOKEN;
  const key = tokenDraftOf(app['key']);
  return key === null ? null : { ...NO_TOKEN, by: 'app', client: textOf(app['client']), key };
};

/** Whether a field's text fits its schema: it is not empty and its pattern, if any, matches. */
export const fitsText = ({ pattern }: SchemaNode, text: string): boolean =>
  text !== '' && (pattern === undefined || compiled(pattern)?.test(text) === true);

/** Whether a command's first line, its program, fits the schema. */
export const fitsProgram = ({ prefixItems }: SchemaNode, command: string): boolean =>
  fitsText(prefixItems?.[0] ?? {}, argumentsOf(command)[0] ?? '');

/** The source that is entered, undefined while one of its fields does not fit. */
export const tokenDraftValue = (forms: TokenForms, draft: TokenDraft): JsonValue | undefined => {
  if (draft.by === 'file') return fitsText(forms.file, draft.file) ? { file: draft.file } : undefined;
  if (draft.by === 'command')
    return fitsProgram(forms.command, draft.command) ? { command: argumentsOf(draft.command) } : undefined;
  if (draft.by === '' || forms.app === null || !fitsText(forms.app.client, draft.client)) return undefined;
  const key = tokenDraftValue(forms.app.key, draft.key ?? NO_TOKEN);
  return key === undefined ? undefined : { app: { client: draft.client, key } };
};
