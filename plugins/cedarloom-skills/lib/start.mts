// Starts another CLI the same way on every system, by the cross-spawn package. A program starts directly; a batch file, which is
// what npm installs for a CLI on Windows, runs in cmd.exe with every argument escaped, and an argument that cannot be escaped
// (one with a line break) fails with an error.
import type { SpawnOptions } from 'node:child_process';
import { spawn, spawnSync } from 'cross-spawn';

// npm's batch file starts `node` by its name, which cmd.exe would look for in the current folder, a project's, before PATH.
const inPathOnly = (options: SpawnOptions): SpawnOptions => ({ ...options, env: { ...(options.env ?? process.env), NoDefaultCurrentDirectoryInExePath: '1' } });

export const crossSpawn = {
  spawn: (file: string, args: readonly string[], options: SpawnOptions) => spawn(file, args, inPathOnly(options)),
  spawnSync: (file: string, args: readonly string[], options: SpawnOptions) => spawnSync(file, args, inPathOnly(options)),
} as { readonly spawn: typeof spawn; readonly spawnSync: typeof spawnSync };
