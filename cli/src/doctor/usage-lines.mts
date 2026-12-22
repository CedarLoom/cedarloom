// Each agent's usage lines and where they come from.
import { type Check, type CheckModule, line } from '../doctor.mts';
import { type Install, type Resolved, scriptIn } from '../plugin.mts';
import { started } from '../process.mts';
import { type Doc, isObject, printable } from '../values.mts';

// Claude's usage lines through the cswap accounts provider, as the watcher reads them: the plugin's packages/providers/src/accounts/run.mts
// prints each cswap account's lines, from cswap's settings and the account's own threshold, or why they are unreadable, which holds Claude starts.
async function usageLinesOfAccounts(plugin: Install): Promise<Check> {
  const out = await started(process.execPath, [scriptIn(plugin.folder, 'packages/providers/src/accounts/run.mts'), 'read', '--provider', 'claude=cswap', 'claude'], { timeout: 30_000, killSignal: 'SIGKILL' });
  let reading: Doc | undefined;
  try { reading = JSON.parse(out.stdout)?.[0]; } catch { /* reported below */ }
  if (!isObject(reading)) return line('usage-lines:claude', false, `claude usage lines not read: the plugin's accounts reader ${out.status === 127 ? out.stderr : `exited with status ${out.status}`}`);
  if (reading['state'] !== 'read' || !Array.isArray(reading['accounts'])) return line('usage-lines:claude', false, `claude usage lines not read: ${printable(String(reading['why']))}${reading['hold'] ? '; the watcher holds Claude starts' : ''}`);
  // Accounts by their lines, as numbers and account numbers only.
  const byLines = new Map<string, string[]>();
  for (const a of reading['accounts'].filter(isObject)) {
    const l = isObject(a['lines']) ? `${Number(a['lines']['fiveHour'])}/${Number(a['lines']['weekly'])}%` : 'none';
    byLines.set(l, [...(byLines.get(l) ?? []), String(Number(a['id']))]);
  }
  return line('usage-lines:claude', true, `claude usage lines (5-hour/weekly) from cswap: ${[...byLines].map(([l, ids]) => `${l} account${ids.length > 1 ? 's' : ''} ${ids.join(', ')}`).join('; ') || 'no accounts'}`);
}

async function checks(plugin: Install, resolved: Resolved, usageOff: boolean): Promise<Check[]> {
  if (usageOff) return [line('usage-lines', null, 'usage lines unused: usage.enabled is false in host.json')];
  return Promise.all(Object.entries(resolved.usage.lines).map(async ([agent, l]) => (agent === 'claude' && resolved.accounts?.[agent]?.provider === 'cswap' ? usageLinesOfAccounts(plugin)
    : line(`usage-lines:${agent}`, true, `${agent} usage lines (5-hour/weekly) from ${l.layer === 'user' ? 'the user config' : 'the default'}: ${l.fiveHour}/${l.weekly}%`))));
}
export default { order: 110, async run({ own, resolved, usageOff }) { const r = await resolved(); return own && r ? checks(own, r, usageOff) : []; } } satisfies CheckModule;
