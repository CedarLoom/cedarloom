// Whether the watcher runs.
import { type Check, type CheckModule, line } from '../doctor.mts';
import { watcherAsync } from '../plugin.mts';

const check = () => watcherAsync('status').then((s) => {
  const running = s['running'] === true;
  return line('watcher', running, `watcher ${running ? 'running' : 'not running: cedarloom start'}`);
}, (e: unknown) => line('watcher', false, `watcher status not read: ${(e as Error).message}`));
// With no watched project the watcher has nothing to do, so a stopped one is no failure.
const unwatched: Check = { id: 'watcher', status: 'advice', text: 'no project is watched; to watch one: cedarloom watch add <owner/repo> <path>' };
export default {
  order: 140,
  async run({ own, resolved }) {
    if (!own) return [];
    const watch = (await resolved())?.watch;
    return watch && !Object.keys(watch.owners).length && !Object.keys(watch.repos).length ? [unwatched] : [await check()];
  },
} satisfies CheckModule;
