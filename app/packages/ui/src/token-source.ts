import type { JsonValue, SchemaNode } from '@cedarloom/core';
import { compiled } from './setting-draft.ts';

/** Where a token or key is read from: a file, a command that prints it, or an app that mints it. */
export type TokenBy = 'file' | 'command' | 'app';

/** The schemas of an endpoint's address: alone, for one that takes no key, and beside the source of its key. */
export interface EndpointForms {
  open: SchemaNode;
  keyed: SchemaNode;
}

/** The schemas of the sources a token or key takes; `app` is null for one that no app mints, `endpoint` for one without an address. */
export interface TokenForms {
  file: SchemaNode;
  command: SchemaNode;
  app: { client: SchemaNode; key: TokenForms; approve: SchemaNode } | null;
  endpoint: EndpointForms | null;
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
  /** Whether the watcher approves under the owner's login with an app; undefined while not set. */
  approve: boolean | undefined;
  /** The address of the endpoint the key belongs to, '' for none. */
  baseUrl: string;
}

/** The fields of a token or key before a source is picked. */
export const NO_TOKEN: TokenDraft = {
  by: '',
  file: '',
  command: '',
  client: '',
  key: null,
  approve: undefined,
  baseUrl: '',
};

const ADDRESS = 'baseUrl';

const leaves = (node: SchemaNode): SchemaNode[] => node.anyOf?.flatMap(leaves) ?? [node];

// Whether a schema names no values or forms, which the fields do not check.
const isPlain = (node: SchemaNode): boolean =>
  [node.enum, node.const, node.anyOf, node.oneOf].every((keyword) => keyword === undefined);

// Whether a schema is a text that only a pattern and a least length limit, which fitsText checks.
const isText = (node: SchemaNode | undefined): node is SchemaNode => node?.type === 'string' && isPlain(node);

// Whether a schema is a list of such texts.
const isCommand = (node: SchemaNode | undefined): node is SchemaNode =>
  node?.type === 'array' && isPlain(node) && [node.items, ...(node.prefixItems ?? [])].every(isText);

// The schemas of an app's fields, null for any but a client ID and a key with sources of its own, both of which it needs, and a switch it can leave out.
const appOf = ({ properties = {}, required = [] }: SchemaNode): TokenForms['app'] => {
  const { client, key, approve, ...others } = properties;
  const forms = key === undefined ? null : tokenOf(key);
  const isWhole = Object.keys(others).length === 0 && ['client', 'key'].every((one) => required.includes(one));
  return isText(client) && forms !== null && approve?.type === 'boolean' && isWhole
    ? { client, key: forms, approve }
    : null;
};

type Fields = [string, SchemaNode][];

// The schemas of an endpoint's address where each form has one and one form is the address alone; else null.
const endpointOf = (forms: Fields[]): EndpointForms | null => {
  const addresses = forms.map((entries) => new Map(entries).get(ADDRESS));
  const alone = forms.findIndex((entries) => entries.length === 1);
  const open = addresses[alone];
  const keyed = addresses.filter((_, at) => at !== alone);
  const [first] = keyed;
  return isText(open) && isText(first) && keyed.every((one) => JSON.stringify(one) === JSON.stringify(first))
    ? { open, keyed: first }
    : null;
};

/** The sources a setting's schema takes where each of its forms is an object of only a file, a command or an app, each with an
 * endpoint's address or none, which also stands alone; else null. */
export const tokenOf = (node: SchemaNode): TokenForms | null => {
  const all = leaves(node).map(({ properties }): Fields => Object.entries(properties ?? {}));
  const endpoint = endpointOf(all);
  const forms =
    endpoint === null
      ? all
      : all.map((entries) => entries.filter(([key]) => key !== ADDRESS)).filter((entries) => entries.length > 0);
  const only = new Map(forms.flatMap((entries) => (entries.length === 1 ? entries : [])));
  const [file, command, minted] = [only.get('file'), only.get('command'), only.get('app')];
  if (!isText(file) || !isCommand(command)) return null;
  const app = minted === undefined ? null : appOf(minted);
  return forms.length === (app === null ? 2 : 3) ? { file, command, app, endpoint } : null;
};

const isObject = (value: JsonValue | undefined): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: JsonValue | undefined): string => (typeof value === 'string' ? value : '');

// shortcut: an argument that holds a line break or is blank cannot be entered and takes the JSON control, until a command needs one.
const argumentsOf = (command: string): string[] => command.split('\n').filter((line) => line.trim() !== '');

const commandDraft = (command: JsonValue | undefined): TokenDraft | null => {
  const lines = Array.isArray(command) ? command.map(textOf).join('\n') : '';
  return JSON.stringify(argumentsOf(lines)) === JSON.stringify(command)
    ? { ...NO_TOKEN, by: 'command', command: lines }
    : null;
};

const appDraft = (app: JsonValue | undefined): TokenDraft | null => {
  if (!isObject(app)) return null;
  const { client, key: source, approve, ...others } = app;
  const key = tokenDraftOf(source);
  if (key === null || Object.keys(others).length > 0) return null;
  if (approve !== undefined && typeof approve !== 'boolean') return null;
  return { ...NO_TOKEN, by: 'app', client: textOf(client), key, approve };
};

const sourceDraftOf = (value: Record<string, JsonValue>): TokenDraft | null => {
  const { file, command, app, ...others } = value;
  if (Object.keys(others).length > 0 || Object.keys(value).length > 1) return null;
  if (file !== undefined) return { ...NO_TOKEN, by: 'file', file: textOf(file) };
  if (command !== undefined) return commandDraft(command);
  return app === undefined ? NO_TOKEN : appDraft(app);
};

/** What the fields start with for a source the scope holds, empty for none; null for one the fields cannot hold as it is, such as one
 * with a key they do not show. `addressed` reads the address of an endpoint beside it. */
export const tokenDraftOf = (value: JsonValue | undefined, addressed = false): TokenDraft | null => {
  if (!isObject(value)) return NO_TOKEN;
  if (!addressed) return sourceDraftOf(value);
  const { [ADDRESS]: baseUrl, ...source } = value;
  if (baseUrl !== undefined && typeof baseUrl !== 'string') return null;
  const draft = sourceDraftOf(source);
  return draft && { ...draft, baseUrl: textOf(baseUrl) };
};

/** Whether a field's text fits its schema: it is not empty, is long enough and its pattern, if any, matches. */
export const fitsText = ({ pattern, minLength = 1 }: SchemaNode, text: string): boolean =>
  text !== '' &&
  Array.from(text).length >= minLength &&
  (pattern === undefined || compiled(pattern)?.test(text) === true);

/** Whether a command has the program and the arguments its schema asks for, and each fits. */
export const fitsCommand = ({ items = {}, prefixItems = [], minItems = 1 }: SchemaNode, command: string): boolean => {
  const all = argumentsOf(command);
  return all.length >= Math.max(1, minItems) && all.every((one, at) => fitsText(prefixItems[at] ?? items, one));
};

// The app that is entered, undefined while one of its fields does not fit.
const appValue = (
  forms: NonNullable<TokenForms['app']>,
  { client, key: source, approve }: TokenDraft,
): JsonValue | undefined => {
  const key = tokenDraftValue(forms.key, source ?? NO_TOKEN);
  if (key === undefined || !fitsText(forms.client, client)) return undefined;
  return { app: approve === undefined ? { client, key } : { client, key, approve } };
};

// The source alone that is entered, undefined while one of its fields does not fit.
const sourceValue = (forms: TokenForms, draft: TokenDraft): JsonValue | undefined => {
  if (draft.by === 'file') return fitsText(forms.file, draft.file) ? { file: draft.file } : undefined;
  if (draft.by === 'command')
    return fitsCommand(forms.command, draft.command) ? { command: argumentsOf(draft.command) } : undefined;
  return draft.by === '' || forms.app === null ? undefined : appValue(forms.app, draft);
};

/** The schema an endpoint's address is checked by: that of one without a key while no source is picked. */
export const addressForm = ({ open, keyed }: EndpointForms, { by }: TokenDraft): SchemaNode => (by === '' ? open : keyed);

/** The source that is entered, with the endpoint's address where it has one; undefined while one of its fields does not fit. */
export const tokenDraftValue = (forms: TokenForms, draft: TokenDraft): JsonValue | undefined => {
  const { endpoint } = forms;
  if (endpoint === null) return sourceValue(forms, draft);
  const source = draft.by === '' ? {} : sourceValue(forms, draft);
  if (!isObject(source) || !fitsText(addressForm(endpoint, draft), draft.baseUrl)) return undefined;
  return { [ADDRESS]: draft.baseUrl, ...source };
};
