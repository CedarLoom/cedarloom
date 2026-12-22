// The owner's attention marks, read from attention.json in the watcher's state folder; the plugin's watcher script edits them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMarks } from '@cedarloom/watcher/attention-marks';
import { stateFolder } from './plugin.mts';

// The marks, none before the first; throws when the file cannot be read or holds anything else.
export function attentionMarks() {
  const file = join(stateFolder(), 'attention.json');
  let list: unknown;
  try { list = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error(`${file}: not read, fix or remove it first: ${(e as Error).message}`);
  }
  if (!isMarks(list)) throw new Error(`${file}: not a list of attention marks, fix or remove it first`);
  return list;
}
