// The plugin's review agents in Codex's own agents folder, where Codex has the plugin: a warning, since Codex works without them.
import { codexAgentDrift, codexAgentsFolder } from '../codex-agents.mts';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { installOf } from '../plugin.mts';
import { printable } from '../values.mts';

function checks(): Check[] {
  const plugin = installOf('codex')?.folder;
  if (plugin === undefined) return [];
  const warn = (text: string): Check[] => [{ id: 'codex-agents', status: 'warn', text: printable(text) }];
  try {
    const drift = codexAgentDrift(plugin);
    if (!drift.length) return [line('codex-agents', true, `Codex review agents in ${codexAgentsFolder()} are the plugin's`)];
    return warn(`Codex review agents in ${codexAgentsFolder()}: ${drift.map(({ name, state }) => `${name} ${state}`).join(', ')}; to repair them: cedarloom update`);
  } catch (e) { return warn(`Codex review agents not checked: ${(e as Error).message}; to repair them: cedarloom update`); }
}
export default { order: 155, run: checks } satisfies CheckModule;
