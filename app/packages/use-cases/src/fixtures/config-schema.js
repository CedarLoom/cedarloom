// cedarloom's config schema as `cedarloom config schema --json` prints it, from packages/config of this checkout: the tests,
// the showcase data and the fake cedarloom read it here. Plain JavaScript, so the UI's tsconfig, without Node's types, reads only the
// .d.ts beside it.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CONFIG = fileURLToPath(new URL('../../../../../packages/config/src/config.mts', import.meta.url));
let printed;

export const configSchemaText = () => {
  printed ??= execFileSync(process.execPath, [CONFIG, '--schema'], { encoding: 'utf8', maxBuffer: 1 << 25 });
  return printed;
};
