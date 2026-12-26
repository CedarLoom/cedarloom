// The app's zod readers of each `cedarloom --json` document: the `readers` of src/contract/<document>.ts in core, or in use-cases
// where the reader lives there (cli/README.md#json-contract).
import { readdirSync } from 'node:fs';
import { basename } from 'node:path';
import { z } from 'zod';

const FOLDERS = ['../../core/src/contract/', '../src/contract/'].map((path) => new URL(path, import.meta.url));

// A file of a document's readers.
const ReadersFile = z.object({ readers: z.array(z.instanceof(z.ZodType)).min(1) });

const documents = await Promise.all(
  FOLDERS.flatMap((folder) =>
    readdirSync(folder)
      .filter((file) => file.endsWith('.ts'))
      .map(async (file): Promise<[string, z.ZodType[]]> => {
        const { readers } = ReadersFile.parse(await import(new URL(file, folder).href));
        return [basename(file, '.ts'), readers];
      }),
  ),
);
const twice = documents.find(([name], at) => documents.findIndex(([other]) => other === name) !== at);
if (twice) throw new Error(`${twice[0]}.ts is in both contract folders`);

/** The readers of each document, by its name. */
export const contractReaders: ReadonlyMap<string, z.ZodType[]> = new Map(documents);

/** The JSON Schema of a reader's input, so a field a newer command adds passes. */
export function inputSchema(reader: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...schema } = z.toJSONSchema(reader, { io: 'input' });
  return schema;
}
