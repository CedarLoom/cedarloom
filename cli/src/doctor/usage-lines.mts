// Each agent's usage lines and where they come from.
import { type Check, type CheckModule, line } from '../doctor.mts';
import { type Install, type Resolved, scriptIn } from '../plugin.mts';
import { started } from '../process.mts';
import { type Doc, printable } from '../values.mts';
import { isObject } from '@cedarloom/shared/is-object';

type Lines = Resolved['usage']['lines'][string];
const sourceOf = (l: Lines) => (l.layer === 'user' ? 'the user config' : 'the default');

// The usage lines of agent's accounts through an extension's accounts provider, as the watcher reads them: the plugin's
// packages/providers/src/accounts/run.mts prints each account's own lines, where it has some, or why the accounts are unreadable, which
// holds the agent's starts. An account without lines of its own uses l, the user config's.
async function usageLinesOfAccounts(plugin: Install, agent: string, provider: string, l: Lines): Promise<Check> {
  const id = `usage-lines:${agent}`;
  const out = await started(process.execPath, [scriptIn(plugin.folder, 'packages/providers/src/accounts/run.mts'), 'read', '--provider', `${agent}=${provider}`, agent], { timeout: 30_000, killSignal: 'SIGKILL' });
  let reading: Doc | undefined;
  try { reading = JSON.parse(out.stdout)?.[0]; } catch { /* reported below */ }
  if (!isObject(reading)) return line(id, false, `${agent} usage lines not read: the plugin's accounts reader ${out.status === 127 ? out.stderr : `exited with status ${out.status}`}`);
  if (reading['state'] !== 'read' || !Array.isArray(reading['accounts'])) return line(id, false, `${agent} usage lines not read: ${printable(String(reading['why']))}${reading['hold'] ? `; the watcher holds the starts on ${agent}` : ''}`);
  // Accounts by their lines, as numbers and account ids only.
  const byLines = new Map<string, string[]>();
  for (const a of reading['accounts'].filter(isObject)) {
    const own = isObject(a['lines']) ? `${Number(a['lines']['fiveHour'])}/${Number(a['lines']['weekly'])}%` : `${l.fiveHour}/${l.weekly}% (${sourceOf(l)})`;
    byLines.set(own, [...(byLines.get(own) ?? []), printable(String(a['id']))]);
  }
  return line(id, true, `${agent} usage lines (5-hour/weekly) from ${printable(provider)}: ${[...byLines].map(([own, ids]) => `${own} account${ids.length > 1 ? 's' : ''} ${ids.join(', ')}`).join('; ') || 'no accounts'}`);
}

async function checks(plugin: Install, resolved: Resolved, usageOff: boolean): Promise<Check[]> {
  if (usageOff) return [line('usage-lines', null, 'usage lines unused: usage.enabled is false in host.json')];
  return Promise.all(Object.entries(resolved.usage.lines).map(async ([agent, l]) => {
    const provider = resolved.accounts?.[agent]?.provider;
    return provider?.includes('/') ? usageLinesOfAccounts(plugin, agent, provider, l)
      : line(`usage-lines:${agent}`, true, `${agent} usage lines (5-hour/weekly) from ${sourceOf(l)}: ${l.fiveHour}/${l.weekly}%`);
  }));
}
export default { order: 110, async run({ own, resolved, usageOff }) { const r = await resolved(); return own && r ? checks(own, r, usageOff) : []; } } satisfies CheckModule;
