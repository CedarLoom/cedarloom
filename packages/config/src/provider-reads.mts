// What a synchronous caller reads from the accounts and the model providers: each reading runs the provider's own command as a process
// (packages/providers/src/accounts/run.mts, packages/providers/src/model/run.mts), so nothing here imports a provider's code.
import { execFile, execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { AccountsConfig } from '@cedarloom/contracts/accounts';
import type { Agent } from '@cedarloom/hosts/registry';
import type { AgentUsage } from '@cedarloom/hosts/agent/contract';

const ACCOUNTS = fileURLToPath(new URL('../../providers/src/accounts/run.mts', import.meta.url));
const MODEL = fileURLToPath(new URL('../../providers/src/model/run.mts', import.meta.url));
// The whole reading of the accounts ends within READ_MS.
const READ_MS = 20_000;
// The whole search of the routes ends within ROUTES_MS: they answer in parallel within 5 s.
const ROUTES_MS = 10_000;
// The time the keys workers.models names add to it (packages/providers/src/session/credentials.mts COMMAND_MS).
const KEYS_MS = 10_000;

// The readings of agents, each read in parallel in a process of its own so a synchronous caller waits at most READ_MS. Never throws.
export function readAccounts(agents: Agent[], configured?: AccountsConfig): AgentUsage[] {
  if (!agents.length) return [];
  try { return accountsOf(agents, execFileSync(process.execPath, accountsArgs(agents, configured), { ...accountsOptions(), stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return unknownAccounts(agents, configured); }
}
// readAccounts without holding the caller.
export const readAccountsBeside = (agents: Agent[], configured?: AccountsConfig): Promise<AgentUsage[]> => new Promise((done) => {
  if (!agents.length) return done([]);
  const child = execFile(process.execPath, accountsArgs(agents, configured), accountsOptions(), (failed, out) => {
    try { if (failed) throw failed; done(accountsOf(agents, out)); } catch { done(unknownAccounts(agents, configured)); }
  });
  child.stdin?.end();
});
const accountsArgs = (agents: Agent[], configured?: AccountsConfig) => [ACCOUNTS, 'read', ...Object.entries(configured ?? {}).flatMap(([a, p]) => (p ? ['--provider', `${a}=${p}`] : [])), ...agents];
const accountsOptions = () => ({ encoding: 'utf8' as const, cwd: homedir(), env: process.env, timeout: READ_MS, killSignal: 'SIGKILL' as const, maxBuffer: 16 << 20, windowsHide: true });
function accountsOf(agents: Agent[], out: string): AgentUsage[] {
  const read = JSON.parse(out) as unknown;
  if (!Array.isArray(read) || read.length !== agents.length) throw new Error('the accounts readers gave no reading per agent');
  return read as AgentUsage[];
}
// An agent on an extension's accounts provider holds its starts, as a failed read of that provider does (extension.mts).
const unknownAccounts = (agents: Agent[], configured?: AccountsConfig): AgentUsage[] => agents.map((a) => ({ agent: a, reader: 'packages/providers/src/accounts/run.mts', state: 'unknown', why: 'the accounts readers failed', ...(configured?.[a]?.includes('/') ? { hold: true as const } : {}) }));

// Each open model's OpenCode model on the route that takes it now, null where none does. references: also on the routes the user config's
// workers.models names, for a worker the watcher starts; a session has only its own environment's keys. Never throws: a failed search leaves every model
// without a route.
export function openRoutes(models: string[], { env = process.env, references = false }: { env?: Record<string, string | undefined>; references?: boolean } = {}): Record<string, string | null> {
  if (!models.length) return {};
  try {
    const found = JSON.parse(execFileSync(process.execPath, [MODEL, 'routes', ...(references ? ['--references'] : []), ...models], { encoding: 'utf8', cwd: homedir(), env, stdio: ['ignore', 'pipe', 'ignore'], timeout: ROUTES_MS + (references ? KEYS_MS : 0), killSignal: 'SIGKILL', windowsHide: true })) as Record<string, string | null>;
    return Object.fromEntries(models.map((m) => [m, typeof found[m] === 'string' ? found[m] : null]));
  } catch {
    return Object.fromEntries(models.map((m) => [m, null]));
  }
}
