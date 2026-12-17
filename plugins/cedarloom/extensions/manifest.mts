// The check of an extension's cedarloom-extension.json against the contract of site/docs/extensions.mdx: its keys, its id, each
// contribution point's entries, and settings[].schema / actions[].input JSON Schemas (output schemas are checked at ext run).
import { escaped } from '../watcher/policy.mjs';
import { hasSecretSchema, isObject, schemaErrors } from './schema.mts';
export { isObject };

// An id is the extension's folder name in the store: 2 to 64 chars, one case, no leading dot, no trailing hyphen, never a Windows device name.
export const ID = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
export const FULL_SHA = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
export const NAME = /^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;
// A provider declared by an approved extension: <extension id>/<provider name>, matching ID and NAME.
export const EXTENSION_PROVIDER = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;

export function parseExtensionProvider(value: string): { id: string; provider: string } | null {
  const slash = value.indexOf('/');
  if (slash <= 0 || value.indexOf('/', slash + 1) !== -1) return null;
  const id = value.slice(0, slash);
  const provider = value.slice(slash + 1);
  return ID.test(id) && NAME.test(provider) ? { id, provider } : null;
}

export const isExtensionProvider = (value: unknown): value is string => typeof value === 'string' && parseExtensionProvider(value) !== null;
const VERSION = /^[\x21-\x7e]{1,64}$/;
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const UNSAFE_URL = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const SCP_URL = /^[A-Za-z0-9._][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^\s]+$/;

export type Scheme = 'https' | 'ssh' | 'file';

// Validates a git remote URL and returns its protocol scheme, or null. An https or ssh URL may go over either transport (ext.mts
// transports), after the user's url.<base>.insteadOf rewrites: each must hold for ssh's reading of its authority too.
export function parseUrl(raw: string): { url: string; scheme: Scheme } | null {
  if (!raw || raw.includes('\\') || UNSAFE_URL.test(raw)) return null;
  if (/^(?:https|ssh|file):\/\//.test(raw)) {
    let parsed: URL;
    try { parsed = new URL(raw); } catch { return null; }
    if (parsed.protocol === 'https:') {
      // A rewrite to ssh hands git's ssh the text up to the first / undecoded, so ? and # would move the host past the one checked
      // here, and % would differ from it.
      if (raw.includes('?') || raw.includes('#') || (raw.slice('https://'.length).split('/')[0] ?? '').includes('%')) return null;
      if (!parsed.hostname || parsed.hostname.startsWith('-') || parsed.username || parsed.password) return null;
      return { url: raw, scheme: 'https' };
    }
    if (parsed.protocol === 'ssh:') {
      // Git scans for / (not ? or #) to end ssh:// authority, so reject ? and # to prevent authority differential bypasses.
      if (raw.includes('?') || raw.includes('#') || parsed.search || parsed.hash || parsed.pathname.length <= 1) return null;
      if (!parsed.hostname || parsed.hostname.startsWith('-') || parsed.hostname.includes('%') || parsed.password || parsed.username.startsWith('-') || parsed.username.includes('%')) return null;
      return { url: raw, scheme: 'ssh' };
    }
    if (parsed.protocol === 'file:') {
      if ((parsed.hostname !== '' && parsed.hostname !== 'localhost') || parsed.username || parsed.password || parsed.pathname.length <= 1) return null;
      return { url: raw, scheme: 'file' };
    }
    return null;
  }
  if (SCP_URL.test(raw) && !raw.includes('::')) return { url: raw, scheme: 'ssh' };
  return null;
}

const VIEW_KINDS = ['table', 'list', 'stat', 'chart'] as const;
const FLOW_POINTS = ['ready.before', 'gate.before', 'review.before', 'review.findings', 'pr.before', 'followUp.redCi', 'followUp.conflict', 'merge.before'] as const;

const POINTS = {
  commands: ['description', 'argv', 'output'],
  views: ['kind', 'command'],
  actions: ['description', 'view', 'argv', 'output'],
  settings: ['description', 'schema'],
  providers: ['capability', 'argv', 'output'],
  agentPlugins: ['path'],
  checks: ['points', 'argv', 'output'],
} as const;

const OPTIONAL_POINTS: Partial<Record<keyof typeof POINTS, readonly string[]>> = {
  actions: ['input', 'row'],
};

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
export const descriptionRule = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 300 && v.trim().length > 0 && !UNSAFE_TEXT.test(v);

// A relative path strictly inside the extension folder: no leading /, no Windows drive, no \, no trailing /, no empty/. /../.git segments, no control or bidi chars.
export const inFolder = (v: unknown) =>
  typeof v === 'string'
  && v.length > 0
  && !UNSAFE_TEXT.test(v)
  && !v.includes('\\')
  && !v.startsWith('/')
  && !/^[A-Za-z]:/.test(v)
  && !v.endsWith('/')
  && v.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');

const argvRule = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && !s.includes('\0')) && inFolder(v[0]);
const pointsRule = (v: unknown) =>
  Array.isArray(v)
  && v.length > 0
  && v.every((p) => typeof p === 'string' && (FLOW_POINTS as readonly string[]).includes(p))
  && new Set(v).size === v.length;

const validNames = (list: unknown): Set<string> => {
  const out = new Set<string>();
  if (!Array.isArray(list)) return out;
  for (const entry of list) {
    if (!isObject(entry)) continue;
    const name = own(entry, 'name');
    if (typeof name === 'string' && NAME.test(name)) out.add(name);
  }
  return out;
};

// The names of the manifest's table views: a row action acts on a row of one.
const tableViews = (manifest: Record<string, unknown>): Set<string> => {
  const views = own(manifest, 'views');
  return new Set(Array.isArray(views) ? views.flatMap((v) => (isObject(v) && own(v, 'kind') === 'table' && typeof own(v, 'name') === 'string' ? [own(v, 'name') as string] : [])) : []);
};

type Rule = (v: unknown, manifest: Record<string, unknown>, entry: Record<string, unknown>) => boolean;
const RULES: Record<string, [Rule, string]> = {
  description: [descriptionRule, 'must be one non-blank line of 1 to 300 characters with no control or format characters'],
  argv: [argvRule, 'must be a program in the extension folder (a relative path with no . or .. segment) and its arguments'],
  output: [isObject, 'must be a JSON Schema object'],
  input: [isObject, 'must be a JSON Schema object'],
  schema: [isObject, 'must be a JSON Schema object'],
  kind: [(v) => typeof v === 'string' && (VIEW_KINDS as readonly string[]).includes(v), `must be one of ${VIEW_KINDS.join(', ')}`],
  command: [(v, m) => typeof v === 'string' && validNames(own(m, 'commands')).has(v), "must name one of the extension's commands"],
  view: [(v, m) => typeof v === 'string' && validNames(own(m, 'views')).has(v), "must name one of the extension's views"],
  capability: [(v) => typeof v === 'string' && NAME.test(v), 'must be a capability name (1 to 64 lower-case letters, digits and hyphens, starting with a letter and not ending with a hyphen)'],
  path: [inFolder, 'must be a folder in the extension folder (a relative path with no . or .. segment)'],
  points: [pointsRule, `must be a non-empty list of unique flow point names (${FLOW_POINTS.join(', ')})`],
  row: [(v, m, e) => descriptionRule(v) && tableViews(m).has(own(e, 'view') as string), 'must name a column of a table view: the action\'s view must be of kind table, and the column 1 to 300 characters with no control or format characters'],
};

const shown = (key: string) => escaped(key.length > 60 ? `${key.slice(0, 60)}...` : key);
const unknown = (o: Record<string, unknown>, allowed: readonly string[], at: string) =>
  Object.keys(o).filter((k) => !k.startsWith('//') && !allowed.includes(k)).map((k) => `${at}${shown(k)}: not a key here`);

// Each way manifest breaks the contract, one line each; none for a manifest add may store.
export function manifestErrors(manifest: unknown): string[] {
  if (!isObject(manifest)) return ['the manifest must be a JSON object'];
  const errors = unknown(manifest, ['id', 'version', 'description', ...Object.keys(POINTS)], '');
  const id = own(manifest, 'id');
  if (typeof id !== 'string' || !ID.test(id)) errors.push('id: must be 2 to 64 lower-case letters, digits and hyphens, starting with a letter, not ending with a hyphen, and no device name such as con');
  const version = own(manifest, 'version');
  if (typeof version !== 'string' || !VERSION.test(version)) errors.push('version: must be 1 to 64 non-whitespace printable ASCII characters');
  if (!descriptionRule(own(manifest, 'description'))) errors.push('description: must be one non-blank line of 1 to 300 characters with no control or format characters');
  const commandNames = validNames(own(manifest, 'commands'));
  for (const [point, keys] of Object.entries(POINTS) as [keyof typeof POINTS, readonly string[]][]) {
    const list = own(manifest, point);
    if (list === undefined) continue;
    if (!Array.isArray(list)) { errors.push(`${point}: must be a list`); continue; }
    const optKeys = OPTIONAL_POINTS[point] ?? [];
    const seen = new Set<string>();
    list.forEach((entry, i) => {
      const at = `${point}[${i}].`;
      if (!isObject(entry)) { errors.push(`${point}[${i}]: must be an object`); return; }
      errors.push(...unknown(entry, ['name', ...keys, ...optKeys], at));
      const name = own(entry, 'name');
      if (typeof name !== 'string' || !NAME.test(name)) errors.push(`${at}name: must be 1 to 64 lower-case letters, digits and hyphens, starting with a letter and not ending with a hyphen`);
      else if (seen.has(name)) errors.push(`${at}name: ${name} comes twice in ${point}`);
      else {
        seen.add(name);
        if (point === 'actions' && commandNames.has(name)) errors.push(`${at}name: ${name} collides with a command of the same name`);
      }
      for (const key of keys) {
        const [valid, rule] = RULES[key]!;
        const value = own(entry, key);
        if (!valid(value, manifest, entry)) {
          errors.push(`${at}${key}: ${value === undefined ? 'missing' : rule}`);
        } else if (point === 'settings' && key === 'schema') {
          if (hasSecretSchema(value)) errors.push(`${at}schema: secret settings are not allowed: tokens stay out of extensions`);
          else for (const err of schemaErrors(value)) errors.push(`${at}schema: ${err}`);
        }
      }
      for (const key of optKeys) {
        const value = own(entry, key);
        if (value === undefined) continue;
        const [valid, rule] = RULES[key]!;
        if (!valid(value, manifest, entry)) {
          errors.push(`${at}${key}: ${rule}`);
        } else if (point === 'actions' && key === 'input') {
          for (const err of schemaErrors(value)) errors.push(`${at}input: ${err}`);
        }
      }
    });
  }
  return errors;
}

// Each point the manifest fills (non-empty list), with its entries' names in order.
export function contributions(manifest: Record<string, unknown>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const point of Object.keys(POINTS)) {
    const list = own(manifest, point);
    if (!Array.isArray(list) || !list.length) continue;
    const names = list.flatMap((e) => {
      if (!isObject(e)) return [];
      const name = own(e, 'name');
      return typeof name === 'string' ? [name] : [];
    });
    if (names.length) out[point] = names;
  }
  return out;
}
