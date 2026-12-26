// Whether the plugin's loader accepts the config.
import { existsSync } from 'node:fs';
import { modeOf } from '@cedarloom/shared/order';
import { type Edit, edit } from '../config-edit.mts';
import { type CheckModule, line } from '../doctor.mts';
import { userFile } from '../plugin.mts';
import { userDoc } from '../user-config.mts';
import { type Doc, isObject, quoted } from '../values.mts';

// The command that sets a refused watch section anew, with a mode in place of the list paused and each enabled in it; none where it holds
// neither. One write of the whole section: at no moment does a repository that was paused or switched off count as in work mode fix.
function modeCommand(doc: Doc): string | undefined {
  if (!isObject(doc['watch'])) return undefined;
  const { paused, ...watch } = structuredClone(doc['watch']);
  const objects = (o: unknown) => (isObject(o) ? Object.values(o).filter(isObject) : []);
  const owners = objects(watch['owners']);
  let found = paused !== undefined;
  const switched = (entry: Doc, on?: 'fix') => {
    if (!Object.hasOwn(entry, 'enabled')) return;
    found = true;
    const mode = entry['enabled'] === false ? 'off' : entry['workMode'] ?? on;
    delete entry['enabled'];
    if (mode !== undefined) entry['workMode'] = mode;
  };
  // A repository switched on under a switched-off owner keeps that against the owner's mode.
  for (const owner of owners) for (const repo of objects(owner['repos'])) switched(repo, owner['enabled'] === false ? 'fix' : undefined);
  for (const entry of [...owners, ...objects(watch['repos'])]) switched(entry);
  if (!found) return undefined;
  for (const repo of Array.isArray(paused) ? paused.filter((r) => typeof r === 'string') : []) {
    const pause: Edit = { name: 'mode', target: repo, mode: 'watch' };
    // One switched off stays so, and one that neither an entry nor its owner's watches.
    if (modeOf({ owners: {}, repos: {}, ...watch }, repo) !== 'off') try { edit({ watch }, pause); } catch { /* not watched */ }
  }
  return `cedarloom config set watch ${quoted(JSON.stringify(watch))}`;
}

// The command that takes scoring.auto out of a refused config and, where it was on and kaizen.auto is not set, lets Kaizen score by itself in
// its place; none without it.
function autoCommand(doc: Doc): string | undefined {
  const { scoring, kaizen } = doc;
  if (!isObject(scoring) || !Object.hasOwn(scoring, 'auto')) return undefined;
  const remove = 'cedarloom config set scoring.auto null';
  return scoring['auto'] === true && !(isObject(kaizen) && isObject(kaizen['auto'])) ? `${remove} && cedarloom config set kaizen.auto ${quoted(JSON.stringify({ tokensPerWeek: 1_000_000, actions: ['score'] }))}` : remove;
}

export default {
  order: 60,
  async run({ config }) {
    const cfg = await config();
    if (!cfg) return [];
    if (cfg.status === 0) return [line('config', true, `user config ${userFile()}${existsSync(userFile()) ? '' : ' does not exist yet, so the defaults hold'}`)];
    let fix: string | undefined, auto: string | undefined;
    try { const doc = userDoc(); fix = modeCommand(doc); auto = autoCommand(doc); } catch { /* no JSON: the loader's text says so */ }
    return [line('config', false, `user config: ${cfg.stderr}${fix === undefined ? '' : `\nworkMode replaces the list paused and each enabled of watch; set every place named above at once: ${fix}`}${auto === undefined ? '' : `\nkaizen.auto replaces scoring.auto, with the tokens it may spend in 7 days, a number of your choice: ${auto}`}`)];
  },
} satisfies CheckModule;
