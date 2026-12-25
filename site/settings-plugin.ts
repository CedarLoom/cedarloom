import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {LoadContext, Plugin} from '@docusaurus/types';

// One property at any depth: its path is dotted, with [] for an entry of an array.
export type Field = {
  // The setting's plain name; empty for a field of an array's entry, which has none.
  title: string;
  path: string;
  id: string;
  type: string;
  allowed: string | null;
  // A literal value is printed as code; none and built in are words.
  fallback: {text: string; literal: boolean};
  required: boolean;
  description: string;
  // A definition expanded under an earlier field: its fields are listed there.
  sameAs: {path: string; id: string} | null;
};

// A top-level setting, with its JSON example and every field below it.
export type Setting = Field & {example: string; fields: Field[]};

// The settings of cedarloom.json, and the title of each key of host.json by its dotted path.
export type Settings = {settings: Setting[]; hostTitles: Record<string, string>};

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
  examples?: unknown[];
  required?: string[];
  properties?: Record<string, Node>;
};
type Schema = Node & {$defs: Record<string, Node>};

// Reads each setting, its fields, defaults and example from the schema of the project config, cedarloom.json, and the titles of host.json
// from its form, so the page cannot drift from them.
export default function settingsPlugin(context: LoadContext): Plugin<Settings> {
  const root = resolve(context.siteDir, '..');
  const config = join(root, 'packages/config/src');
  return {
    name: 'cedarloom-settings',
    async loadContent() {
      const schema = JSON.parse(readFileSync(join(config, 'cedarloom.schema.json'), 'utf8')) as Schema;

      // A $ref keeps its own description and default, if it has them, over the definition's.
      const deref = (node: Node): Node => {
        const name = node.$ref?.replace('#/$defs/', '');
        if (!name) return node;
        const def = schema.$defs[name];
        if (!def) throw new Error(`cedarloom.schema.json: ${node.$ref} names no definition`);
        return {...def, description: node.description ?? def.description, default: node.default ?? def.default};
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
        // A branch of anyOf with allowed values is named by its type, as in grade: fast, standard, frontier.
        const branches = n.anyOf?.map((b) => {
          const allowed = allowedOf(b);
          return allowed && `${typeOf(b)}: ${allowed}`;
        });
        return branches?.filter(Boolean).join('; ') || null;
      };
      const fallbackOf = (node: Node): Field['fallback'] => {
        const value = node.default;
        if (node.properties) return {text: 'per field', literal: false};
        if (value === undefined || value === null || (Array.isArray(value) && !value.length)) return {text: 'none', literal: false};
        if (Array.isArray(value)) return {text: 'built in', literal: false};
        return {text: String(value), literal: true};
      };
      const idOf = (path: string) => path.replace(/\[\]|\$/g, '').replaceAll('.', '-');

      // A definition used by several fields is expanded once, under the first; the others point there.
      const expanded = new Map<string, string>();
      const below = (node: Node, prefix: string): {fields: Field[]; sameAs: string | null} => {
        const n = deref(node);
        if (n.properties) {
          const first = node.$ref && expanded.get(node.$ref);
          if (first) return {fields: [], sameAs: first};
          if (node.$ref) expanded.set(node.$ref, prefix);
          return {fields: Object.entries(n.properties).flatMap(([name, sub]) => field(name, sub, n.required ?? [], prefix).flat()), sameAs: null};
        }
        const parts = [...(n.anyOf ?? []).map((b) => below(b, prefix)), ...(n.items ? [below(n.items, `${prefix}[]`)] : [])];
        return {fields: parts.flatMap((p) => p.fields), sameAs: parts.find((p) => p.sameAs)?.sameAs ?? null};
      };
      const field = (name: string, sub: Node, required: string[], prefix: string): [Field, Field[]] => {
        const path = prefix ? `${prefix}.${name}` : name;
        // A property's title is its plain name; a definition's title names a type.
        const {title = '', ...form} = sub;
        const n = deref(form);
        const {fields, sameAs} = below(form, path);
        return [
          {
            title,
            path,
            id: idOf(path),
            type: typeOf(form),
            allowed: allowedOf(form),
            fallback: fallbackOf(n),
            required: required.includes(name),
            description: n.description ?? '',
            sameAs: sameAs ? {path: sameAs, id: idOf(sameAs)} : null,
          },
          fields,
        ];
      };

      // A process of its own, so `pnpm start` reads an edited host.mts again: a module imported here is kept.
      const print = 'process.stdout.write(JSON.stringify((await import(process.argv[1])).hostForm()))';
      const host = pathToFileURL(join(config, 'host.mts')).href;
      const hostForm = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', print, host], {encoding: 'utf8'})) as Node;
      const titlesOf = (node: Node, prefix: string): [string, string][] =>
        Object.entries(node.properties ?? {}).flatMap(([name, sub]) => [[`${prefix}${name}`, sub.title ?? ''], ...titlesOf(sub, `${prefix}${name}.`)]);

      const settings = Object.entries(schema.properties ?? {}).map(([name, sub]) => {
        const example = sub.examples?.[0];
        if (example === undefined) throw new Error(`cedarloom.schema.json: ${name} has no examples`);
        const [setting, fields] = field(name, sub, schema.required ?? [], '');
        return {...setting, example: JSON.stringify({[name]: example}, null, 2), fields};
      });
      return {settings, hostTitles: Object.fromEntries(titlesOf(hostForm, ''))};
    },
    contentLoaded({content, actions}) {
      actions.setGlobalData(content);
    },
    getPathsToWatch() {
      return [join(config, 'cedarloom.schema.json'), join(config, 'host.mts')];
    },
  };
}
