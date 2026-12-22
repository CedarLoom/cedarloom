// Runaway memory, as the watcher script reads it: a warning, since CedarLoom still works and ends no foreign process.
import { type Check, type CheckModule, line } from '../doctor.mts';
import { watcherAsync } from '../plugin.mts';
import { type MemoryUse } from '../resource-lines.mts';
import { gib, printable } from '../values.mts';

const check = async (): Promise<Check> => {
  try {
    const { warning, swapBytes, largest } = await watcherAsync<MemoryUse>('memory');
    if (warning) return { id: 'memory-use', status: 'warn', text: printable(warning) };
    if (!largest) return line('memory-use', null, 'largest process not read on this machine');
    return line('memory-use', true, `no process holds more than half of the memory${swapBytes === null ? '' : `, ${gib(swapBytes)} of swap in use`}`);
  } catch (e) { return line('memory-use', false, `memory use not read: ${(e as Error).message}`); }
};
export default { order: 145, run: async ({ own }) => (own ? [await check()] : []) } satisfies CheckModule;
