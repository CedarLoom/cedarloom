import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {LoadContext, Plugin} from '@docusaurus/types';

export type Setting = {
  path: string;
  id: string;
  type: string;
  allowed: string | null;
  // A literal value is printed as code; none and built in are words.
  fallback: {text: string; literal: boolean};
  description: string;
};

export type SettingsGroup = {title: string; id: string; intro: string | null; settings: Setting[]};

type Node = {
  $ref?: string;
  type?: string;
  title?: string;
  description?: string;
  enum?: unknown[];
  anyOf?: Node[];
  items?: Node;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  properties?: Record<string, Node>;
  patternProperties?: Record<string, Node>;
};
type Schema = Node & {$defs: Record<string, Node>};
type Policy = {effective: (file: object) => {policy: Record<string, unknown>}};

const COMMENTS = '^//';
const GENERAL = 'Top level';

// Reads the settings from the schema that the policy reader validates against, and each default from the reader itself, so the page cannot drift from either.
export default function settingsPlugin(context: LoadContext): Plugin<SettingsGroup[]> {
  const root = resolve(context.siteDir, '..');
  const coordinate = join(root, 'plugins/cl-orchestration/skills/coordinate');
  return {
    name: 'cedarloom-settings',
    async loadContent() {
      const schema = JSON.parse(readFileSync(join(coordinate, 'cedarloom.schema.json'), 'utf8')) as Schema;
      const {effective} = (await import(pathToFileURL(join(coordinate, 'policy.mjs')).href)) as Policy;
      const defaults = effective({}).policy;

      // A $ref keeps its own description, if it has one, over the definition's.
      const deref = (node: Node): Node => {
        const name = node.$ref?.replace('#/$defs/', '');
        if (!name) return node;
        const def = schema.$defs[name];
        return {...def, description: node.description ?? def.description};
      };
      const typeOf = (node: Node): string => {
        const n = deref(node);
        if (n.anyOf) return n.anyOf.map(typeOf).join(' or ');
        if (n.title) return n.title;
        if (n.type === 'array') return `array of ${typeOf(n.items ?? {})}`;
        return n.type ?? typeof n.enum?.[0];
      };
      const allowedOf = (node: Node): string | null => {
        const n = deref(node);
        if (n.enum) return n.enum.join(', ');
        if (n.minimum !== undefined && n.maximum !== undefined) return `${n.minimum} to ${n.maximum}`;
        return null;
      };
      const fallbackOf = (path: string, node: Node): Setting['fallback'] => {
        const found = path.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], defaults);
        const value = found === undefined ? node.default : found;
        if (value === undefined || value === null || (Array.isArray(value) && !value.length)) return {text: 'none', literal: false};
        if (Array.isArray(value)) return {text: 'built in', literal: false};
        return {text: String(value), literal: true};
      };
      const idOf = (path: string) => path.replace(/[<>$]/g, '').replaceAll('.', '-');

      const rows = (node: Node, prefix: string, seen: Set<string>): Setting[] => {
        const entries: [string, Node][] = Object.entries(node.properties ?? {});
        for (const [pattern, sub] of Object.entries(node.patternProperties ?? {})) {
          if (pattern !== COMMENTS) entries.push([`<${prefix.split('.').pop()?.replace(/s$/, '')}>`, sub]);
        }
        return entries.flatMap(([name, sub]) => {
          const path = prefix ? `${prefix}.${name}` : name;
          const n = deref(sub);
          const row: Setting = {path, id: idOf(path), type: typeOf(sub), allowed: allowedOf(sub), fallback: fallbackOf(path, n), description: n.description ?? ''};
          // A definition used by several settings is listed once, under the first.
          const first = !sub.$ref || !seen.has(sub.$ref);
          if (sub.$ref) seen.add(sub.$ref);
          return n.type === 'object' && first ? [row, ...rows(n, path, seen)] : [row];
        });
      };

      const seen = new Set<string>();
      const groups: SettingsGroup[] = [{title: GENERAL, id: 'top-level', intro: null, settings: []}];
      for (const [name, sub] of Object.entries(schema.properties ?? {})) {
        const n = deref(sub);
        if (n.type === 'object' && n.properties) {
          groups.push({title: name, id: name, intro: n.description ?? null, settings: rows(n, name, seen)});
        } else {
          groups[0].settings.push(...rows({properties: {[name]: sub}}, '', seen));
        }
      }
      return groups;
    },
    contentLoaded({content, actions}) {
      actions.setGlobalData(content);
    },
    getPathsToWatch() {
      return [join(coordinate, 'cedarloom.schema.json'), join(coordinate, 'policy.mjs')];
    },
  };
}
