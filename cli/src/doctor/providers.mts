// The repository and issue providers of the user config, and of each repository whose local config names its own, each marked experimental
// where it is: no failure, as the owner chose it.
import { type Check, type CheckModule, line } from '../doctor.mts';
import { configsOf, type Resolved } from '../plugin.mts';
import { userDoc } from '../user-config.mts';
import { isObject } from '@cedarloom/shared/is-object';

const shown = (r: Resolved) => Object.entries(r.providers ?? {}).map(([c, name]) => `${c} ${name}${r.experimental?.includes(c) ? ' (experimental)' : ''}`).join(', ');
async function checks(resolved: Resolved): Promise<Check[]> {
  const { repos } = userDoc();
  const local = Object.entries(isObject(repos) ? repos : {}).filter(([r, entry]) => !r.startsWith('//') && isObject(entry) && entry['providers'] !== undefined).map(([r]) => r);
  // The user and local layers alone: providers is a key no project config sets.
  let each: Map<string, Resolved | Error>;
  try { each = local.length ? await configsOf(new Map(local.map((repo) => [repo, null]))) : new Map(); } catch (e) { each = new Map(local.map((repo) => [repo, e as Error])); }
  return [line('providers', true, `providers: ${shown(resolved)}`), ...[...each].map(([repo, cfg]) => (cfg instanceof Error ? line(`providers:${repo}`, false, `${repo}: providers not read: ${cfg.message.split('\n')[0]}`) : line(`providers:${repo}`, true, `${repo}: providers ${shown(cfg)}`)))];
}
export default { order: 90, async run({ resolved }) { const r = await resolved(); return r ? checks(r) : []; } } satisfies CheckModule;
