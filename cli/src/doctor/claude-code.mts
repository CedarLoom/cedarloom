// Claude Code's version against the minimum the plugin names.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { below, type Install, PLUGIN, versionOf } from '../plugin.mts';
import { onPath, started } from '../process.mts';
import { LIMITS } from '../values.mts';

// needed: whether a missing Claude Code is a failure.
async function check(plugin: Install, needed: boolean): Promise<Check> {
  let min: number[] | undefined;
  try { min = versionOf(String(JSON.parse(readFileSync(join(plugin.folder, 'release.json'), 'utf8'))?.claudeCode ?? '')); } catch { /* reported below */ }
  const claude = onPath('claude');
  if (!claude && !needed) return { id: 'claude-code', status: 'advice', text: 'Claude Code is not on the PATH: the watcher needs it' };
  const cc = claude ? await started(claude, ['--version'], LIMITS) : { status: 127, stdout: '', stderr: 'claude is not on the PATH' };
  const have = cc.status === 0 ? versionOf(cc.stdout) : undefined;
  if (!min) return line('claude-code', false, `Claude Code minimum not read from ${PLUGIN}'s release.json`);
  if (!have) return line('claude-code', false, cc.status === 127 ? cc.stderr : `claude --version printed no version (exit status ${cc.status})`);
  return line('claude-code', !below(have, min), `Claude Code ${have.join('.')}${below(have, min) ? `, below the minimum ${min.join('.')}: claude update` : ''}`);
}
// Needed where Claude Code holds the plugin, and for the watcher, once it has a project.
export default {
  order: 50,
  async run({ agent, own, resolved }) {
    if (!own) return [];
    const watch = agent === 'claude' ? undefined : (await resolved())?.watch;
    return [await check(own, agent === 'claude' || !watch || Object.keys(watch.owners).length + Object.keys(watch.repos).length > 0)];
  },
} satisfies CheckModule;
