// Writes cli/contract/<name>.schema.json of each document promised to readers outside this repository, those of
// cli/contract/documents.json and export, from the app's zod readers that parse it (contract-readers.ts): the JSON Schema of each
// reader's input, and allOf of them where several readers parse one document. A part marked with KEPT holds the fields only readers
// outside this repository read, such as the Orca panel, and stays as it is; a promised document no app reader parses stays as it
// is too (cli/README.md#json-contract).
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { contractReaders, inputSchema } from './contract-readers.ts';

const KEPT = 'Kept by hand: the fields readers outside this repository read.';

const CONTRACT = new URL('../../../../cli/contract/', import.meta.url);
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(name, CONTRACT), 'utf8'));

// A committed schema file: its header, and its parts where it has several.
const SchemaFile = z.looseObject({
  $schema: z.string(),
  $id: z.string(),
  title: z.string(),
  allOf: z.array(z.record(z.string(), z.unknown())).optional(),
});

for (const name of [...z.array(z.string()).parse(read('documents.json')), 'export']) {
  const readers = contractReaders.get(name);
  if (!readers) continue;
  const file = `${name}.schema.json`;
  const { $schema, $id, title, allOf, ...single } = SchemaFile.parse(read(file));
  const kept = (allOf ?? [single]).filter((part) => part['$comment'] === KEPT);
  const parts = [...readers.map(inputSchema), ...kept];
  const schema = { $schema, $id, title, ...(parts.length === 1 ? parts[0] : { allOf: parts }) };
  writeFileSync(new URL(file, CONTRACT), `${JSON.stringify(schema, null, 2)}\n`);
}
