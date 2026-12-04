import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/dispatch-guard/dispatch-guard.mjs', import.meta.url));

export const run = (input, env) => spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env });

// The commands as written: String.raw keeps the backslashes of the shell's escapes.
export const raw = String.raw;
