// Claude Code's version against the minimum the plugin names.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { below, type Install, PLUGIN, versionOf } from '../plugin.mts';
import { onPath, started } from '../process.mts';
import { LIMITS } from '../values.mts';

async function check(plugin: Install): Promise<Check> {
  let min: number[] | undefined;
  try { min = versionOf(String(JSON.parse(readFileSync(join(plugin.folder, 'release.json'), 'utf8'))?.claudeCode ?? '')); } catch { /* reported below */ }
  const claude = onPath('claude');
  const cc = claude ? await started(claude, ['--version'], LIMITS) : { status: 127, stdout: '', stderr: 'claude is not on the PATH' };
  const have = cc.status === 0 ? versionOf(cc.stdout) : undefined;
  if (!min) return line('claude-code', false, `Claude Code minimum not read from ${PLUGIN}'s release.json`);
  if (!have) return line('claude-code', false, cc.status === 127 ? cc.stderr : `claude --version printed no version (exit status ${cc.status})`);
  return line('claude-code', !below(have, min), `Claude Code ${have.join('.')}${below(have, min) ? `, below the minimum ${min.join('.')}: claude update` : ''}`);
}
// Checked where Claude Code holds the plugin or is among the user config's agents; missing there, it fails once the watcher has a project.
export default {
  order: 50,
  async run({ agent, own, resolved }) {
    if (!own) return [];
    if (agent !== 'claude') {
      const config = await resolved();
      if (config && !config.agents.includes('claude')) return [];
      if (config && !onPath('claude') && !(Object.keys(config.watch.owners).length + Object.keys(config.watch.repos).length)) return [];
    }
    return [await check(own)];
  },
} satisfies CheckModule;
