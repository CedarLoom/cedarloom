// The command of the agent providers (contract.mts), as packages/providers/src/session/run.mts is the session providers' command: prints the
// model names an agent lists from its program file.
// Usage: node run.mts models <codex | antigravity> <program file>   prints the model names the agent lists as one JSON array, and
//        exits 1 when the list cannot be read or is empty.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { agent } from './contract.mts';

const SELF = fileURLToPath(import.meta.url);
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };

if (isMain()) {
  const [command, name, file, ...extra] = process.argv.slice(2);
  const list = command === 'models' && (name === 'codex' || name === 'antigravity') ? agent(name).models : undefined;
  if (extra.length || !file || !list) {
    console.error('usage: node run.mts models <codex | antigravity> <program file>');
    process.exit(1);
  }
  try {
    const names = await list(file);
    if (!names.length) throw new Error(`${name}: listed no model`);
    console.log(JSON.stringify(names));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
