// Where this machine's watcher leaves the shared work to another: no check sees a teammate's watcher, so it is a note, not a failure.
import { modeOf } from '@cedarloom/shared/order';
import { type Check, type CheckModule } from '../doctor.mts';
import type { Resolved } from '../plugin.mts';

// The entries that set whoseWork to mine, by name and with the key config set takes, of those whose work mode starts work.
function mineIn(cfg: Resolved): [name: string, key: string][] {
  const owners = Object.entries(cfg.owners).map(([login, o]) => [`${login}/*`, `owners.${login}`, o] as const);
  const repos = Object.entries(cfg.repos).map(([repo, e]) => [repo, `repos.${repo}`, e] as const);
  return [...owners, ...repos].flatMap(([name, key, entry]) => (entry.whoseWork === 'mine' && ['fix', 'build'].includes(modeOf(cfg, name)) ? [[name, key]] : []));
}
const note = ([name, key]: [name: string, key: string]): Check => ({
  id: `shared-work:${name}`, status: 'advice',
  text: `${name}: with whoseWork mine your watcher fixes no red default branch and no security alert there and takes no ready issue assigned to nobody; unless a teammate's watcher has mine-and-shared or all, nobody does: cedarloom config set ${key}.whoseWork mine-and-shared`,
});
export default {
  order: 142,
  async run({ own, resolved }) {
    const cfg = own && (await resolved());
    return cfg ? mineIn(cfg).map(note) : [];
  },
} satisfies CheckModule;
