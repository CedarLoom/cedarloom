// The @cedarloom/skills plugin the installed plugin depends on, in Codex, Antigravity and Copilot CLI.
import { type Check, type CheckModule } from '../doctor.mts';
import { agyPlugins, installOf, PLUGIN, pluginAgent, readSkillsPin } from '../plugin.mts';
import { agySkillsInstalled, SKILLS } from '../skills-bundle.mts';

// A line of advice for each of these agents that has the plugin without the skills plugin, with the command that installs it.
function missingBundles(): Check[] {
  let pinFolder: string | undefined;
  try { pinFolder = installOf(pluginAgent())?.folder; } catch { /* invalid pluginAgent */ }
  const pin = readSkillsPin(pinFolder);
  const missing = (host: 'codex' | 'antigravity' | 'copilot', name: string): Check => ({ id: `skills:missing-bundle:${host}`, status: 'advice', text: `skills plugin missing in ${name}: run ${SKILLS[host].install(pin)}` });
  const agyListed = agyPlugins();
  return [
    ...(installOf('codex') && !SKILLS.codex.installed(pin) ? [missing('codex', 'Codex')] : []),
    ...(agyListed.some((p) => p['name'] === PLUGIN) && !agySkillsInstalled(pin, agyListed) ? [missing('antigravity', 'Antigravity')] : []),
    ...(installOf('copilot') && !SKILLS.copilot.installed(pin) ? [missing('copilot', 'Copilot CLI')] : []),
  ];
}

export default { order: 160, run: missingBundles } satisfies CheckModule;
