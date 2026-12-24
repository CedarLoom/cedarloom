import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import type {LoadContext, Plugin} from '@docusaurus/types';

export type Key = {key: string; required: boolean; rule: string; meaning: string};
export type Field = {path: string; type: string; required: boolean; limits: string; description: string};
export type Reference = {
  manifest: Key[];
  points: {point: string; keys: Key[]}[];
  slots: {slot: string; viewKinds: string[]; rowKey: string | null; settings: boolean; whenKeys: string[]; roles: string[]}[];
  when: {key: string; rule: string}[];
  maxWhenValues: number;
  views: {kind: string; fields: Field[]}[];
  // A schema is a list of forms, of which a value takes one.
  providers: {capability: string; subcommands: {name: string; input: Field[][] | null; output: Field[][]}[]}[];
  limits: [string, string][];
  schema: [string, string][];
};
export type ExtensionDocs = {reference: Reference; example: Record<string, string>};

// The files of the example extension the pages show.
const EXAMPLE = ['cedarloom-extension.json', 'bin/countdown.mjs', 'test/countdown.test.mjs'];

// Reads the extension reference from the contract the code applies, and the example's files, so neither page can drift from them.
export default function extensionPlugin(context: LoadContext): Plugin<ExtensionDocs> {
  const script = resolve(context.siteDir, '../.github/scripts/extension-docs.mjs');
  const example = join(context.siteDir, 'extension-example');
  return {
    name: 'cedarloom-extension',
    async loadContent() {
      // A process of its own: Docusaurus loads modules as CommonJS, which has no import.meta.
      const reference = JSON.parse(execFileSync(process.execPath, [script], {encoding: 'utf8'})) as Reference;
      return {reference, example: Object.fromEntries(EXAMPLE.map((file) => [file, readFileSync(join(example, file), 'utf8')]))};
    },
    contentLoaded({content, actions}) {
      actions.setGlobalData(content);
    },
    getPathsToWatch() {
      return EXAMPLE.map((file) => join(example, file));
    },
  };
}
