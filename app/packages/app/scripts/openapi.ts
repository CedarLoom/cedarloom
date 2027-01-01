import { writeFileSync } from 'node:fs';
import { idleMachine } from '../src/idle-machine.ts';
import { buildServer } from '../src/server.ts';
import { Session } from '../src/session.ts';

// Writes the OpenAPI document of the server's routes.
const session = new Session({ now: () => 0, nonce: () => '' });
const app = await buildServer({
  session,
  log: () => undefined,
  machine: idleMachine,
  ui: '',
  metrics: { record: () => undefined },
});
await app.ready();
// fastify-type-provider-zod refers into __shared with a second '#', which no JSON Pointer resolves.
const document = JSON.parse(JSON.stringify(app.swagger()).replaceAll('/__shared#/$defs/', '/__shared/$defs/'));
// The schema library writes each named schema as input and as output: drop the form nothing refers to.
const { schemas } = document.components;
let unused: string[];
do {
  const named = new Set(
    Array.from(JSON.stringify(document).matchAll(/"\$ref":"#\/components\/schemas\/([^"/]+)/g), ([, name]) => name),
  );
  unused = Object.keys(schemas).filter((name) => !named.has(name));
  for (const name of unused) delete schemas[name];
} while (unused.length > 0);
writeFileSync(new URL('../openapi.json', import.meta.url), JSON.stringify(document));
await app.close();
