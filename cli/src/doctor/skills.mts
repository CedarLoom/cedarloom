// The @cedarloom/skills plugin the installed plugin depends on, in Codex, Antigravity and Copilot CLI.
import { type Check, type CheckModule, type Machine } from '../doctor.mts';
import { installOf, PLUGIN, pluginAgent, readSkillsPin } from '../plugin.mts';
import { agySkillsInstalled, SKILLS } from '../skills-bundle.mts';

// A line of advice for each of these agents that has the plugin without the skills plugin, with the command that installs it.
async function missingBundles({ agyPlugins }: Machine): Promise<Check[]> {
  let pinFolder: string | undefined;
  try { pinFolder = installOf(pluginAgent())?.folder; } catch { /* invalid pluginAgent */ }
  const pin = readSkillsPin(pinFolder);
  const missing = (host: 'codex' | 'antigravity' | 'copilot', name: string): Check => ({ id: `skills:missing-bundle:${host}`, status: 'advice', text: `skills plugin missing in ${name}: run ${SKILLS[host].install(pin)}` });
  const listed = await agyPlugins();
  return [
    ...(installOf('codex') && !SKILLS.codex.installed(pin) ? [missing('codex', 'Codex')] : []),
    ...(listed.some((p) => p['name'] === PLUGIN) && !agySkillsInstalled(pin, listed) ? [missing('antigravity', 'Antigravity')] : []),
    ...(installOf('copilot') && !SKILLS.copilot.installed(pin) ? [missing('copilot', 'Copilot CLI')] : []),
  ];
}

export default { order: 160, run: missingBundles } satisfies CheckModule;
