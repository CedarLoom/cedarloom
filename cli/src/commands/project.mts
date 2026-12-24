// cedarloom project: the settings of one watched repository, each with the layer it comes from and the key that sets it for this repository alone.
import { areasOf, entryValue, priorityOf } from '@cedarloom/shared/order';
import { repoArg, scan } from '../arguments.mts';
import { command } from '../command.mts';
import { keyOf } from '../config-edit.mts';
import { type Resolved, repoConfigOf } from '../plugin.mts';
import { cedarloomFile, refuseUndiscovered } from '../repositories.mts';
import { userDoc } from '../user-config.mts';
import { isObject, same } from '../values.mts';

const USAGE = 'project <owner/repo> [--json]';
type Setting = { value: unknown; layer: string; key: string[] };

// The config of repo as the watcher reads it, with the cedarloom.json of its default branch. key: where the user config sets the value for
// repo: its watch entry, or its section of repos; needsHuman at the top level, where set, overrides every entry's.
function settingsOf(repo: string, cfg: Resolved): Record<string, Setting> {
  const { watch, sources, limits } = cfg;
  const doc = userDoc(), login = Object.keys(watch.owners).find((o) => same(o, repo.split('/')[0] ?? ''));
  const own = login === undefined ? watch.repos : watch.owners[login]?.repos ?? {};
  const entry = ['watch', ...(login === undefined ? [] : ['owners', login]), 'repos', keyOf(own, repo)];
  const section = ['repos', keyOf(isObject(doc['repos']) ? doc['repos'] : {}, repo)];
  const at = (value: unknown, layer: string | undefined, key: string[]): Setting => ({ value, layer: layer ?? 'default', key });
  const set = entryValue(watch, repo, 'priority'), priority = priorityOf(watch, repo, cfg.priority);
  const areas = areasOf(watch, repo);
  // An entry that sets the default's value sets it all the same.
  const layerOf = (name: 'needsHuman' | 'session') => (sources[name] ?? 'default') === 'default' && entryValue(watch, repo, name) !== undefined ? 'user' : sources[name];
  return {
    workMode: at(cfg.workMode, sources['workMode'], [...entry, 'workMode']),
    merge: at(cfg.merge, sources['merge'], [...section, 'merge']),
    priority: at(priority, priority !== (set ?? 'normal') ? 'project' : set === undefined ? 'default' : 'user', [...entry, 'priority']),
    needsHuman: at(cfg.needsHuman, layerOf('needsHuman'), doc['needsHuman'] === undefined ? [...entry, 'needsHuman'] : ['needsHuman']),
    session: at(cfg.session, layerOf('session'), [...entry, 'session']),
    maxWorkers: at(limits?.maxWorkers, sources['limits.maxWorkers'], [...entry, 'maxWorkers']),
    maxOpenPullRequests: at(limits?.maxOpenPullRequests, sources['limits.maxOpenPullRequests'], [...entry, 'maxOpenPullRequests']),
    areas: at(Object.fromEntries(areas.map((a) => [a.name, { paths: a.paths, ...a.limits }])), areas.length ? 'user' : 'default', [...entry, 'areas']),
    'flow.default': at(cfg.flow.default, sources['flow.default'], [...section, 'flow', 'default']),
    'flow.select': at(cfg.flow.select, cfg.flow.select[0]?.layer, [...section, 'flow', 'select']),
  };
}

async function project(repo: string, json: boolean) {
  const cfg = await repoConfigOf(repo, await cedarloomFile(repo));
  const { owners, repos } = cfg.watch;
  if (![...Object.keys(owners), ...Object.keys(repos)].some((k) => same(k, repo) || same(k, repo.split('/')[0] ?? ''))) throw new Error(`${repo}: not watched; watch it first: cedarloom watch add ${repo} <path of its clone>`);
  await refuseUndiscovered(cfg, repo);
  const settings = settingsOf(repo, cfg);
  if (json) return console.log(JSON.stringify({ repo, settings }, null, 2));
  const width = Math.max(...Object.keys(settings).map((name) => name.length));
  for (const [name, { value, layer }] of Object.entries(settings)) console.log(`${name.padEnd(width)}  ${typeof value === 'string' ? value : JSON.stringify(value)} (${layer})`);
}

export default command({
  help: { order: 225, text: `  ${USAGE}   one watched repository's work mode, limits and flow settings, each with the config layer it comes from` },
  parse(args) {
    const flags = scan(args, { json: {} }, USAGE, { max: 1 });
    return { name: 'project' as const, repo: repoArg(flags.positionals[0]), json: flags.has('json') };
  },
  run: (c) => project(c.repo, c.json),
});
