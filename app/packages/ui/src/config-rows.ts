import { type ConfigCompare, type ConfigScope, featureEffects, type JsonValue, type SchemaNode } from '@cedarloom/core';
import { type Loosening, loosening } from './setting-rank.ts';

export type CompareRow = Omit<ConfigCompare['rows'][number], 'set'> & {
  set?: { scope: ConfigScope; key: string; value?: JsonValue } | undefined;
};

const FEATURE_NAME = /^[a-z][A-Za-z]{0,31}$/;
// Agent-vendor rows always stay copyable commands or steps even if a compare payload carries extra fields.
const VENDOR_KEYS: ReadonlySet<string> = new Set(['installed', 'version', 'source', 'enabled', 'hooks']);
// Fallback when GET /api/settings has not loaded; with the schema loaded, x-effect decides.
const FALLBACK_SECURITY_FEATURES: ReadonlySet<string> = new Set(['rules', 'guard', 'kaizen']);

/** Where a writable Suggestions tab row writes through `cedarloom config set`. */
export type ConfigWriteTarget =
  { kind: 'feature'; feature: string; scope: ConfigScope } | { kind: 'setting'; path: string[]; scope: ConfigScope };

/** The input control that fits a writable Suggestions tab setting. */
export type ConfigInput =
  | { kind: 'toggle' }
  | { kind: 'choice'; options: JsonValue[] }
  | { kind: 'text'; draftKind: 'string' | 'integer' | 'number' };

/** One suggested value change ready to send through `cedarloom config set`. */
export interface RecommendedChange {
  key: string;
  target: ConfigWriteTarget;
  actual: JsonValue | undefined;
  suggested: JsonValue;
  /** The JSON value passed to `cedarloom config set` (may be `null` to reset a role or grade). */
  value: JsonValue;
  /** Whether the setting affects security. */
  security: boolean;
  command: string;
}

/** One row of the Suggestions tab with its edit metadata. */
export interface ConfigRowModel {
  row: CompareRow;
  target: ConfigWriteTarget | null;
  input: ConfigInput | null;
  security: boolean;
  recommended: RecommendedChange | null;
}

/** One agent sub-tab on the Suggestions tab with its rows and differing count. */
export interface AgentConfigTab {
  agent: string;
  differs: number;
  rows: ConfigRowModel[];
  recommended: RecommendedChange[];
}

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
  record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;

// Walks a dotted path down `properties`, returning null if any segment is missing.
const walkProperties = (start: SchemaNode, rest: string[]): SchemaNode | null => {
  let node: SchemaNode = start;
  for (const part of rest) {
    const child = own(node.properties, part);
    if (child === undefined) return null;
    node = child;
  }
  return node;
};

// Resolves a dotted setting path to its leaf schema node and top-level security flag, skipping features and repos.
const schemaField = (
  schema: SchemaNode | undefined,
  path: string[],
): { node: SchemaNode; security: boolean } | null => {
  const head = path[0];
  if (schema === undefined || head === undefined || head === 'features' || head === 'repos') return null;
  const top = own(schema.properties, head);
  if (top === undefined || !(top['x-scopes'] ?? []).includes('user')) return null;
  const node = walkProperties(top, path.slice(1));
  return node === null ? null : { node, security: (top['x-effect'] ?? []).includes('security') };
};

// Maps a scalar schema node to its Suggestions tab input kind, or null for objects/arrays/unions.
const inputFromSchema = (node: SchemaNode): ConfigInput | null => {
  if (node.enum !== undefined && node.enum.length > 0) return { kind: 'choice', options: node.enum };
  if (node.type === 'boolean') return { kind: 'toggle' };
  if (node.type === 'string' || node.type === 'integer' || node.type === 'number') {
    return { kind: 'text', draftKind: node.type };
  }
  return null;
};

// Infers an input kind from a compare row's value when schema metadata is absent.
const inputFromValue = (value: JsonValue | undefined): ConfigInput => {
  if (typeof value === 'boolean') return { kind: 'toggle' };
  if (typeof value === 'number') return { kind: 'text', draftKind: Number.isInteger(value) ? 'integer' : 'number' };
  return { kind: 'text', draftKind: 'string' };
};

/** The `cedarloom config set` command that writes `value` to `key` in `scope`. */
export const configSetCommand = (key: string, value: JsonValue, scope: ConfigScope = 'user'): string =>
  `cedarloom config set --scope ${scope} ${key} ${JSON.stringify(value)}`;

// Whether a dotted CedarLoom config key is security-affecting according to the schema (or conservative fallback when absent).
const keySecurity = (schema: SchemaNode | undefined, key: string): boolean => {
  if (key.startsWith('features.')) {
    const feature = key.slice('features.'.length);
    return schema !== undefined
      ? featureEffects(schema, feature).includes('security')
      : FALLBACK_SECURITY_FEATURES.has(feature);
  }
  if (schema === undefined) return true;
  const head = key.split('.')[0] ?? '';
  return (own(schema.properties, head)?.['x-effect'] ?? []).includes('security');
};

// Maps a structured `set: { scope, key, value }` compare target to its write target.
const targetOfSet = (set: NonNullable<CompareRow['set']>): { target: ConfigWriteTarget; value: JsonValue } | null => {
  if (set.value === undefined) return null;
  if (set.key.startsWith('features.') && typeof set.value === 'boolean') {
    const feature = set.key.slice('features.'.length);
    return FEATURE_NAME.test(feature)
      ? { target: { kind: 'feature', feature, scope: set.scope }, value: set.value }
      : null;
  }
  const path = set.key.split('.');
  return path.length > 0 && path.every((segment) => segment.length > 0)
    ? { target: { kind: 'setting', path, scope: set.scope }, value: set.value }
    : null;
};

const READ_ONLY: { target: ConfigWriteTarget | null; input: ConfigInput | null; security: boolean } = {
  target: null,
  input: null,
  security: false,
};

// Resolves a feature row's toggle target and security flag.
const editableFeature = (row: CompareRow, schema: SchemaNode | undefined) => {
  const feature = row.key.slice('features.'.length);
  if (!FEATURE_NAME.test(feature)) return READ_ONLY;
  return {
    target: { kind: 'feature', feature, scope: 'user' } as const,
    input: { kind: 'toggle' } as const,
    security: keySecurity(schema, row.key),
  };
};

// Legacy fix-string fallback when neither schema nor structured `set` identifies an inline input.
const editableFallback = (row: CompareRow, path: string[]) =>
  row.set === undefined && row.fix?.startsWith('cedarloom config set ')
    ? {
        target: { kind: 'setting', path, scope: 'user' } as const,
        input: inputFromValue(row.suggested ?? row.actual),
        security: false,
      }
    : READ_ONLY;

// Resolves write target, input control, and security flag for one compare row.
const editableOf = (
  row: CompareRow,
  schema: SchemaNode | undefined,
): { target: ConfigWriteTarget | null; input: ConfigInput | null; security: boolean } => {
  if (VENDOR_KEYS.has(row.key)) return READ_ONLY;
  if (row.key.startsWith('features.')) return editableFeature(row, schema);
  const path = row.key.split('.');
  const found = schemaField(schema, path);
  if (found !== null) {
    const input = inputFromSchema(found.node);
    return input === null
      ? READ_ONLY
      : { target: { kind: 'setting', path, scope: 'user' }, input, security: found.security };
  }
  return editableFallback(row, path);
};

/** The path of the setting a write targets. */
export const pathOf = (target: ConfigWriteTarget): string[] =>
  target.kind === 'feature' ? ['features', target.feature] : target.path;

/** What a write to `target` loosens where the setting holds `before`, null where it asks nothing; `security`: its section affects security. */
export const loosensAt = (
  { target, security }: Pick<ConfigRowModel, 'security'> & { target: ConfigWriteTarget },
  before: JsonValue | undefined,
  after: JsonValue,
): Loosening | null =>
  loosening({ path: pathOf(target), effects: security ? ['security'] : [] }, before ?? null, after);

// Builds a RecommendedChange from an optional structured `row.set` target, else falls back to a scalar writable row.
const recommendedOf = (
  row: CompareRow,
  schema: SchemaNode | undefined,
  editable: { target: ConfigWriteTarget | null; security: boolean },
): { recommended: RecommendedChange | null; security: boolean } => {
  if (row.state === 'match' || VENDOR_KEYS.has(row.key)) return { recommended: null, security: editable.security };
  if (row.set !== undefined) {
    const resolved = targetOfSet(row.set);
    if (resolved === null) return { recommended: null, security: editable.security };
    const { target, value } = resolved;
    const security = editable.security || keySecurity(schema, row.set.key) || keySecurity(schema, row.key);
    return {
      security,
      recommended: {
        key: row.key,
        target,
        actual: row.actual,
        suggested: row.suggested ?? value,
        value,
        security,
        command: configSetCommand(row.set.key, value, row.set.scope),
      },
    };
  }
  if (editable.target !== null && row.suggested !== undefined) {
    return {
      security: editable.security,
      recommended: {
        key: row.key,
        target: editable.target,
        actual: row.actual,
        suggested: row.suggested,
        value: row.suggested,
        security: editable.security,
        command: configSetCommand(row.key, row.suggested, editable.target.scope),
      },
    };
  }
  return { recommended: null, security: editable.security };
};

/** Builds the view model of one compare row, including its input type and optional suggested-value action. */
export const configRowModel = (row: CompareRow, schema: SchemaNode | undefined): ConfigRowModel => {
  const editable = editableOf(row, schema);
  const { recommended, security } = recommendedOf(row, schema, editable);
  return { row, target: editable.target, input: editable.input, security, recommended };
};

/** Groups compare rows into one sub-tab per agent in compare order, with each agent's differing count and applicable recommendations. */
export const agentConfigTabs = (rows: CompareRow[], schema: SchemaNode | undefined): AgentConfigTab[] => {
  const agents = [...new Set(rows.map(({ agent }) => agent))];
  return agents.map((agent) => {
    const models = rows.filter((row) => row.agent === agent).map((row) => configRowModel(row, schema));
    const differs = models.filter(({ row }) => row.state !== 'match').length;
    const recommended = models.flatMap(({ recommended: change }) => (change === null ? [] : [change]));
    return { agent, differs, rows: models, recommended };
  });
};
