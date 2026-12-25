// Free disk in the home folder against the watcher's floor.
import { statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { type CheckModule, line } from '../doctor.mts';
import { gib } from '../values.mts';

// The watcher starts no worker at or below this free disk (DISK_FLOOR in the plugin's packages/watcher/src/capacity.mts).
const DISK_FLOOR = 20 * 2 ** 30;

const check = () => {
  try {
    const d = statfsSync(homedir()), free = d.bavail * d.bsize;
    return line('disk', free > DISK_FLOOR, `free disk ${gib(free)} in ${homedir()}${free > DISK_FLOOR ? '' : `, at or below the watcher's floor of ${gib(DISK_FLOOR)}: the watcher starts no worker`}`);
  } catch (e) { return line('disk', false, `free disk not read: ${(e as Error).message}`); }
};
export default { order: 40, run: () => [check()] } satisfies CheckModule;
