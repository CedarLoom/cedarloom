// Whether the plugin's loader accepts the config.
import { existsSync } from 'node:fs';
import { type CheckModule, line } from '../doctor.mts';
import { userFile } from '../plugin.mts';
import { userDoc } from '../user-config.mts';
import { type Doc, quoted } from '../values.mts';
import { isObject } from '@cedarloom/shared/is-object';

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
    let auto: string | undefined;
    try { auto = autoCommand(userDoc()); } catch { /* no JSON: the loader's text says so */ }
    return [line('config', false, `user config: ${cfg.stderr}${auto === undefined ? '' : `\nkaizen.auto replaces scoring.auto, with the tokens it may spend in 7 days, a number of your choice: ${auto}`}`)];
  },
} satisfies CheckModule;
