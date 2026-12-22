// A worker agent signed in here (an active account read ok by the plugin's accounts reader) but not in the user config's agents, where no
// graded role runs.
import { type Check, type CheckModule } from '../doctor.mts';
import { type Install, type Resolved, scriptIn } from '../plugin.mts';
import { started } from '../process.mts';
import { type Doc, isObject } from '../values.mts';

// The worker agents with a signed-in account to note, of the plugin's packages/hosts/src/agent/contract.mts: OpenCode's API keys are no
// sign-in. The CLI imports no plugin code.
const WORKER_AGENTS = ['claude', 'codex', 'antigravity'];

async function checks(plugin: Install, resolved: Resolved): Promise<Check[]> {
  const missing = WORKER_AGENTS.filter((a) => !resolved.agents.includes(a));
  if (!missing.length) return [];
  const flags = missing.flatMap((a) => (resolved.accounts?.[a]?.provider ? ['--provider', `${a}=${resolved.accounts[a].provider}`] : []));
  const out = await started(process.execPath, [scriptIn(plugin.folder, 'packages/providers/src/accounts/run.mts'), 'read', ...flags, ...missing], { timeout: 30_000, killSignal: 'SIGKILL' });
  let read: unknown;
  try { read = JSON.parse(out.stdout); } catch { /* none read: none noted */ }
  const signedIn = (Array.isArray(read) ? read : []).filter((r): r is Doc => isObject(r) && r['state'] === 'read' && Array.isArray(r['accounts'])
    && r['accounts'].some((a) => isObject(a) && a['active'] === true && a['status'] === 'ok')).map((r) => String(r['agent'])).filter((a) => missing.includes(a));
  return signedIn.length ? [{ id: 'agents', status: 'advice', text: `${signedIn.join(', ')} signed in but not in the user config's agents, so no graded role runs there: cedarloom config set agents '${JSON.stringify([...resolved.agents, ...signedIn])}'` }] : [];
}
export default { order: 120, async run({ own, resolved, usageOff }) { const r = await resolved(); return own && r && !usageOff ? checks(own, r) : []; } } satisfies CheckModule;
