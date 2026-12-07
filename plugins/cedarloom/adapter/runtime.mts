// The command of a machine config's runtime (docs/runtime-adapters.md#choose-a-runtime), for the watcher and the coordinator.
// Usage: node runtime.mts <runtime> <subcommand> [arguments]: runs the runtime's adapter with its stdout, stderr and exit status.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

// The adapters that ship in this folder, each as adapter/<name>.mts.
export const ADAPTERS = ['plain', 'terminal', 'orca', 't3code', 'herdr', 'paseo'];

// The program and its leading arguments: a name of ADAPTERS runs its adapter here, a .mts, .mjs or .js path runs with this Node.js,
// any other path as an executable. Throws when there is nothing to run.
export function command(runtime: string): [string, string[]] {
  if (ADAPTERS.includes(runtime)) return [process.execPath, [fileURLToPath(new URL(`${runtime}.mts`, import.meta.url))]];
  if (!isAbsolute(runtime)) throw new Error(`the runtime ${runtime} is none of ${ADAPTERS.join(', ')} and no absolute path`);
  // The loader checks only that a path is absolute: the file may come and go.
  if (!existsSync(runtime)) throw new Error(`the runtime ${runtime} is no file: set runtime in the machine config to the adapter's current path`);
  return /\.(mts|mjs|js)$/.test(runtime) ? [process.execPath, [runtime]] : [runtime, []];
}

// The watcher imports command; only the command line runs the adapter.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const [runtime, ...args] = process.argv.slice(2);
  try {
    if (!runtime) throw new Error('usage: node runtime.mts <runtime> <subcommand> [arguments]');
    const [file, lead] = command(runtime);
    const run = spawnSync(file, [...lead, ...args], { stdio: 'inherit' });
    if (run.error) throw run.error;
    process.exit(run.status ?? 2);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
}
