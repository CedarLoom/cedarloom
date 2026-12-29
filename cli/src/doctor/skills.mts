// The cedarloom-skills plugin the installed plugin depends on, in Codex, Antigravity and Copilot CLI; Claude Code's own list names it missing.
import { type Check, type CheckModule, type Machine } from '../doctor.mts';
import { installOf, PLUGIN } from '../plugin.mts';
import { agySkillsInstalled, SKILLS } from '../skills-bundle.mts';

// A line of advice for each of these agents that has the plugin without the skills plugin, with the command that installs it.
async function missingBundles({ agyPlugins }: Machine): Promise<Check[]> {
  const missing = (host: 'codex' | 'antigravity' | 'copilot', name: string): Check => ({ id: `skills:missing-bundle:${host}`, status: 'advice', text: `skills plugin of this release missing in ${name}: run ${SKILLS[host].install()}` });
  const listed = await agyPlugins();
  const codex = (): Check[] => {
    try { return SKILLS.codex.installed() ? [] : [missing('codex', 'Codex')]; } catch (e) { return [{ id: 'skills:missing-bundle:codex', status: 'warn', text: `skills plugin in Codex not checked: ${(e as Error).message}` }]; }
  };
  return [
    ...(installOf('codex') ? codex() : []),
    ...(listed.some((p) => p['name'] === PLUGIN) && !agySkillsInstalled(listed) ? [missing('antigravity', 'Antigravity')] : []),
    ...(installOf('copilot') && !SKILLS.copilot.installed() ? [missing('copilot', 'Copilot CLI')] : []),
  ];
}

export default { order: 160, run: missingBundles } satisfies CheckModule;
