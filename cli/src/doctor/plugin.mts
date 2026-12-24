// The plugin's install in the plugin agent, at this command's version, and whether the agent loads it.
import { type Check, type CheckModule, line, type Machine } from '../doctor.mts';
import { MARKETPLACE, PLUGIN, PLUGIN_AGENTS, VERSION } from '../plugin.mts';
import { printable } from '../values.mts';

const check = async ({ agent, own, refused }: Machine): Promise<Check> => {
  if (!agent || refused !== undefined) return line('plugin', false, refused ?? '');
  const name = PLUGIN_AGENTS[agent].name;
  if (!own) return line('plugin', false, `${PLUGIN}@${MARKETPLACE} is not installed in ${name}, the plugin agent: ${PLUGIN_AGENTS[agent].install}`);
  const errors = await PLUGIN_AGENTS[agent].loadErrors?.() ?? [];
  const loads = errors.length ? `, failed to load: ${printable(errors.join('; '))}` : '';
  return line('plugin', own.version === VERSION && !loads, `${PLUGIN} ${own.version} in ${name}, the plugin agent${own.version === VERSION ? '' : `, cedarloom is ${VERSION}`}${loads}`);
};
export default { order: 10, run: async (machine) => [await check(machine)] } satisfies CheckModule;
