import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { contractReaders, inputSchema } from '../scripts/contract-readers.ts';
import { configSchemaText } from './fixtures/config-schema.js';

// The schema of the file bench export writes, which no reader of a document takes.
const benchExport = new URL('../../../../packages/bench/src/export.schema.json', import.meta.url);
const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8'));

// Each recorded --json document with the name of the document the command prints (cli/README.md#json-contract).
const documents: [string, string, () => unknown][] = [
  ...[
    'bench-compare',
    'bench-diff',
    'bench-export',
    'bench-list',
    'bench-runs',
    'bench-show',
    'bench-show-try',
    'choices',
    'choices-as',
    'clean',
    'config-compare',
    'config-show',
    'doctor',
    'ext-list',
    'flow-catalog',
    'flow-delete',
    'flow-list',
    'flow-preview',
    'flow-resolve',
    'flow-save',
    'flow-show',
    'flow-validate',
    'guard-list',
    'guard-test',
    'health',
    'improvements',
    'issue-view',
    'list',
    'logs',
    'measures',
    'measures-cost',
    'measures-rows',
    'mishaps',
    'overview',
    'pr',
    'queue',
    'report',
    'resources',
    'run-list',
    'run-log',
    'run-show',
    'scores',
    'setup-machine',
    'status',
    'tasks',
    'tickets',
    'todo',
    'triage-last',
    'triggers-disable',
    'triggers-enable',
    'triggers-events',
    'triggers-list',
    'triggers-preview',
    'triggers-remove',
    'triggers-run',
    'triggers-test',
    'watch-list',
  ].map((name): [string, string, () => unknown] => [`${name}.json`, name, () => fixture(`${name}.json`)]),
  ['config schema --json', 'config-schema', () => JSON.parse(configSchemaText())],
  ['pr-list.json', 'pr', () => fixture('pr-list.json')],
  ['project-list.json', 'project-list', () => fixture('project-list.json')],
  ['config-show-full.json', 'config-show', () => fixture('config-show-full.json')],
  ['proposals.json', 'proposals-list', () => fixture('proposals.json')],
  ['bench-add.json', 'bench-add-dry-run', () => fixture('bench-add.json')],
  ['bench-show-earlier.json', 'bench-show', () => fixture('bench-show-earlier.json')],
  ['score-estimate.json', 'score-dry-run', () => fixture('score-estimate.json')],
  // accounts --json --since: the recorded reading alone, with no reading before it.
  ['accounts.json', 'accounts-since', () => ({ ...fixture('accounts.json'), past: [] })],
  // resources --json --since: the fake command prints the current document with the recorded past.
  [
    'resources.json with resources-past.json',
    'resources-since',
    () => ({ ...fixture('resources.json'), ...fixture('resources-past.json') }),
  ],
];

describe('recorded cedarloom documents', () => {
  it.each(documents)('%s fits the readers of %s', (_name, document, read) => {
    const ajv = new Ajv2020({ allErrors: true });
    addFormats.default(ajv);
    const schemas =
      document === 'bench-export'
        ? [JSON.parse(readFileSync(benchExport, 'utf8'))]
        : (contractReaders.get(document) ?? []).map(inputSchema);
    expect(schemas).not.toEqual([]);
    for (const schema of schemas) {
      const fits = ajv.compile(schema);
      expect(fits(read()), ajv.errorsText(fits.errors)).toBe(true);
    }
  });
});
