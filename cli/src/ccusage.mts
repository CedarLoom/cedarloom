// The script of the ccusage that npm installs beside this command, which prices the sessions (packages/monitor/src/cost.mts); empty
// where it is missing.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function ccusage(): string {
  try {
    const file = fileURLToPath(import.meta.resolve('ccusage/src/cli.js'));
    return existsSync(file) ? file : '';
  } catch { return ''; }
}
