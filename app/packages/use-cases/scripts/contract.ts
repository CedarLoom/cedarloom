// Writes cli/contract/<name>.schema.json from the zod readers of the app that parse each document: zod's JSON Schema of each
// reader's input, so a field a newer command adds passes, and allOf of them where several readers parse one document. A document's
// readers are the `readers` of src/contract/<name>.ts in core, or in use-cases where the reader lives there. A part
// marked with KEPT holds the fields only readers outside this repository read, such as the Orca panel, and stays as it is; a
// document no app reader parses has no file there and stays as it is (cli/README.md#json-contract).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { z } from 'zod';

const KEPT = 'Kept by hand: the fields readers outside this repository read.';

const FOLDERS = ['../../core/src/contract/', '../src/contract/'].map((path) => new URL(path, import.meta.url));

// A file of a document's readers.
const ReadersFile = z.object({ readers: z.array(z.instanceof(z.ZodType)) });

type Schema = Record<string, unknown>;
// A committed schema file: its header, and its parts where it has several.
const SchemaFile = z.looseObject({
  $schema: z.string(),
  $id: z.string(),
  title: z.string(),
  allOf: z.array(z.record(z.string(), z.unknown())).optional(),
});

const documents = await Promise.all(
  FOLDERS.flatMap((folder) =>
    readdirSync(folder)
      .filter((file) => file.endsWith('.ts'))
      .map(async (file) => {
        const { readers } = ReadersFile.parse(await import(new URL(file, folder).href));
        return { name: basename(file, '.ts'), readers };
      }),
  ),
);
const twice = documents.find(({ name }, at) => documents.findIndex((other) => other.name === name) !== at);
if (twice) throw new Error(`${twice.name}.ts is in both contract folders`);
for (const { name, readers } of documents) {
  const file = new URL(`../../../../cli/contract/${name}.schema.json`, import.meta.url);
  const { $schema, $id, title, allOf, ...single } = SchemaFile.parse(JSON.parse(readFileSync(file, 'utf8')));
  const kept = (allOf ?? [single]).filter((part) => part['$comment'] === KEPT);
  const parts = [
    ...readers.map((reader) => {
      const { $schema: _, ...part } = z.toJSONSchema(reader, { io: 'input' }) as Schema;
      return part;
    }),
    ...kept,
  ];
  const schema = { $schema, $id, title, ...(parts.length === 1 ? parts[0] : { allOf: parts }) };
  writeFileSync(file, `${JSON.stringify(schema, null, 2)}\n`);
}
