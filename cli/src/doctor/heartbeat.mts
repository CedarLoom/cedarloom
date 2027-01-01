// notify.heartbeat of the user config, and the watcher's last ping, from heartbeat.json in its state folder.
import { join } from 'node:path';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { stateFolder } from '../plugin.mts';
import { userDoc } from '../user-config.mts';
import { readJson } from '../values.mts';
import { isObject } from '@cedarloom/shared/is-object';

const check = (): Check => {
  const { notify } = userDoc();
  if (!isObject(notify) || notify['heartbeat'] === undefined) return { id: 'heartbeat', status: 'advice', text: 'notify.heartbeat is not set, so a watcher that stops goes unnoticed: docs/watcher/scheduled.md#heartbeat' };
  const last = readJson(join(stateFolder(), 'heartbeat.json'));
  if (!isObject(last) || typeof last['at'] !== 'string' || typeof last['sent'] !== 'boolean') return line('heartbeat', null, 'notify.heartbeat is set; the watcher has sent no ping yet');
  return line('heartbeat', last['sent'], `notify.heartbeat: last ping ${last['at']}, ${last['sent'] ? 'sent' : 'not sent: watcher.log says why'}`);
};
export default { order: 80, run: async ({ resolved }) => ((await resolved()) ? [check()] : []) } satisfies CheckModule;
