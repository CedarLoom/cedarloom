// The folder of the mishap log, which the monitor writes and the watcher's weekly analysis reads.
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { Refused } from './config.mts';
import { stateFolder, userFolder } from '@cedarloom/shared/state';

// monitor.folder of the user config when it sets one, else the default; other keys of the config are not read. The watcher's weekly
// analysis reads the cause files there.
export function mishapFolder() {
  const config = join(userFolder(), 'cedarloom.json');
  let text: string | undefined;
  try { text = readFileSync(config, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  let set: unknown;
  if (text !== undefined) {
    let monitor: unknown;
    try { monitor = (JSON.parse(text) as { monitor?: unknown } | null)?.monitor; } catch { throw new Refused(`${config}: is not valid JSON`); }
    if (monitor !== undefined && (monitor === null || typeof monitor !== 'object')) throw new Refused(`${config}: monitor must be an object`);
    set = monitor !== undefined && 'folder' in monitor ? monitor.folder : undefined;
  }
  if (set === undefined) return join(stateFolder(), 'mishaps');
  if (typeof set !== 'string' || !isAbsolute(set)) throw new Refused(`${config}: monitor.folder must be an absolute path`);
  return set;
}
