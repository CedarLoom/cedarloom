import { type ConfigCompare, featureEffects, type JsonValue, type SchemaNode } from '@cedarloom/core';

type CompareRow = ConfigCompare['rows'][number];

const FEATURE_NAME = /^[a-z][A-Za-z]{0,31}$/;
// Fallback when GET /api/settings has not loaded; with the schema loaded, x-effect decides.
const FALLBACK_SECURITY_FEATURES: ReadonlySet<string> = new Set(['rules', 'guard', 'kaizen']);

/** Where a writable Config tab row writes through `cedarloom config set`. */
export type ConfigWriteTarget = { kind: 'feature'; feature: string } | { kind: 'setting'; path: string[] };

/** The input control that fits a writable Config tab setting. */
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
  security: boolean;
  command: string;
}

/** One row of the Settings Config tab with its edit metadata. */
export interface ConfigRowModel {
  row: CompareRow;
  target: ConfigWriteTarget | null;
  input: ConfigInput | null;
  security: boolean;
  recommended: RecommendedChange | null;
}

/** One agent sub-tab on the Settings Config tab with its rows and differing count. */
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

// Maps a scalar schema node to its Config tab input kind, or null for objects/arrays/unions.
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

/** The `cedarloom config set` command that writes `value` to `key` in the user config. */
export const configSetCommand = (key: string, value: JsonValue): string =>
  `cedarloom config set --scope user ${key} ${JSON.stringify(value)}`;

// Resolves write target, input control, and security flag for one compare row.
const editableOf = (
  row: CompareRow,
  schema: SchemaNode | undefined,
): { target: ConfigWriteTarget | null; input: ConfigInput | null; security: boolean } => {
  if (row.key.startsWith('features.')) {
    const feature = row.key.slice('features.'.length);
    if (!FEATURE_NAME.test(feature)) return { target: null, input: null, security: false };
    const security =
      schema !== undefined
        ? featureEffects(schema, feature).includes('security')
        : FALLBACK_SECURITY_FEATURES.has(feature);
    return { target: { kind: 'feature', feature }, input: { kind: 'toggle' }, security };
  }
  const path = row.key.split('.');
  const found = schemaField(schema, path);
  if (found !== null) {
    const input = inputFromSchema(found.node);
    return input === null
      ? { target: null, input: null, security: false }
      : { target: { kind: 'setting', path }, input, security: found.security };
  }
  if (row.fix?.startsWith('cedarloom config set ')) {
    return { target: { kind: 'setting', path }, input: inputFromValue(row.suggested ?? row.actual), security: false };
  }
  return { target: null, input: null, security: false };
};

/** Whether setting `row` to `nextValue` requires security confirmation first. */
export const needsConfigConfirm = (
  model: Pick<ConfigRowModel, 'target' | 'security'>,
  nextValue: JsonValue,
): boolean => {
  if (!model.security) return false;
  if (model.target?.kind === 'feature') return nextValue === false;
  return true;
};

/** Builds the view model of one compare row, including its input type and optional suggested-value action. */
export const configRowModel = (row: CompareRow, schema: SchemaNode | undefined): ConfigRowModel => {
  const { target, input, security } = editableOf(row, schema);
  const recommended: RecommendedChange | null =
    target !== null && row.state !== 'match' && row.suggested !== undefined
      ? {
          key: row.key,
          target,
          actual: row.actual,
          suggested: row.suggested,
          security: needsConfigConfirm({ target, security }, row.suggested),
          command: configSetCommand(row.key, row.suggested),
        }
      : null;
  return { row, target, input, security, recommended };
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
