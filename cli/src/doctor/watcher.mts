// Whether the watcher runs.
import { type CheckModule, line } from '../doctor.mts';
import { watcherAsync } from '../plugin.mts';

const check = () => watcherAsync('status').then((s) => {
  const running = s['running'] === true;
  return line('watcher', running, `watcher ${running ? 'running' : 'not running: cedarloom start'}`);
}, (e: unknown) => line('watcher', false, `watcher status not read: ${(e as Error).message}`));
export default { order: 140, run: async ({ own }) => (own ? [await check()] : []) } satisfies CheckModule;
