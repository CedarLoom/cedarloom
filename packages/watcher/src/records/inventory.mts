// The inventory of a job's sessions (docs/monitor.md#inventory), by the lines the plugin's SessionStart hook wrote to sessions.jsonl.
import { join } from 'node:path';
import { stateFolder } from '@cedarloom/shared/state';
import { rows } from '../tasks.mts';

// The hash the oldest line of one of sessions names, which its start wrote; undefined where none does, as for a sandboxed worker, whose
// hook writes to the state folder of its private home.
export function inventoryOf(sessions: string[] | 'unreadable'): string | undefined {
  if (sessions === 'unreadable') return undefined;
  const line = rows<{ session: unknown; inventory: unknown }>(join(stateFolder(), 'sessions.jsonl')).find((l) => sessions.includes(String(l.session)) && typeof l.inventory === 'string');
  return line?.inventory as string | undefined;
}
