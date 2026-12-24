// The disk CedarLoom's leftovers use and what needs a person, from the watcher's last daily cleanup.
import { join } from 'node:path';
import { type CheckModule, line } from '../doctor.mts';
import { isLeftovers, leftoverCheck } from '../leftovers.mts';
import { stateFolder } from '../plugin.mts';
import { readJson } from '../values.mts';

const check = () => {
  const use = readJson(join(stateFolder(), 'disk.json'));
  if (!isLeftovers(use)) return line('leftovers', null, 'leftovers: not measured before the watcher\'s first daily cleanup');
  const { warn, text } = leftoverCheck(use);
  return { ...line('leftovers', true, text), ...(warn ? { status: 'warn' as const } : {}) };
};
export default { order: 45, run: () => [check()] } satisfies CheckModule;
