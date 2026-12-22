// What a synchronous caller reads from the accounts and the model providers: each reading runs the provider's own command as a process
// (packages/providers/src/accounts/run.mts, packages/providers/src/model/run.mts), so nothing here imports a provider's code.
import { execFileSync } from 'node:child_process';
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

// The readings of agents, each read in parallel in a process of its own so a synchronous caller waits at most READ_MS. Never throws.
export function readAccounts(agents: Agent[], configured?: AccountsConfig): AgentUsage[] {
  if (!agents.length) return [];
  const flags = configured
    ? Object.entries(configured).flatMap(([a, p]) => (p ? ['--provider', `${a}=${p}`] : []))
    : [];
  try {
    const read = JSON.parse(execFileSync(process.execPath, [ACCOUNTS, 'read', ...flags, ...agents], { encoding: 'utf8', cwd: homedir(), env: process.env, stdio: ['ignore', 'pipe', 'ignore'], timeout: READ_MS, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true }));
    if (Array.isArray(read) && read.length === agents.length) return read as AgentUsage[];
  } catch { /* each agent reads unknown below */ }
  // An agent on an extension's accounts provider holds its starts, as a failed read of that provider does (extension.mts).
  return agents.map((a) => ({ agent: a, reader: 'packages/providers/src/accounts/run.mts', state: 'unknown', why: 'the accounts readers failed', ...(configured?.[a]?.includes('/') ? { hold: true as const } : {}) }));
}

// Each open model's OpenCode model on the route that takes it now, null where none does. Never throws: a failed search leaves every model
// without a route.
export function openRoutes(models: string[], env: Record<string, string | undefined> = process.env): Record<string, string | null> {
  if (!models.length) return {};
  try {
    const found = JSON.parse(execFileSync(process.execPath, [MODEL, 'routes', ...models], { encoding: 'utf8', cwd: homedir(), env, stdio: ['ignore', 'pipe', 'ignore'], timeout: ROUTES_MS, killSignal: 'SIGKILL', windowsHide: true })) as Record<string, string | null>;
    return Object.fromEntries(models.map((m) => [m, typeof found[m] === 'string' ? found[m] : null]));
  } catch {
    return Object.fromEntries(models.map((m) => [m, null]));
  }
}
