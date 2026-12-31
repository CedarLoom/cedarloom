#!/usr/bin/env node
// The cedarloom command starts here. Plain syntax only, so an old Node.js reaches the version check before the import loads
// code it cannot run.
import { nodeSupported } from '@cedarloom/shared/node-range';
import { readFileSync } from 'node:fs';

const required = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node;
const found = process.versions.node;
if (nodeSupported(found, required)) await (await import('./main.mts')).main();
else {
  process.stderr.write(`cedarloom needs Node.js ${required}, found ${found}\n`);
  process.exitCode = 1;
}
