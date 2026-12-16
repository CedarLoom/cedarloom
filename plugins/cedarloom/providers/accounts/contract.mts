// The accounts providers (docs/providers/accounts.md, docs/decisions/0011-extensions.md): one capability for reading account usage
// and login health per worker agent. cswap reads the Claude account pool; signed-in reads each agent's signed-in account through
// its agent provider.
import { program } from '../../core/git.mts';
import type { AgentUsage, WorkerAgent } from '../agent/contract.mts';
import { cswap } from './cswap.mts';
import { signedIn } from './signed-in.mts';

export const ACCOUNTS_PROVIDERS = ['cswap', 'signed-in'] as const;
export type AccountProviderName = (typeof ACCOUNTS_PROVIDERS)[number];

// Which accounts providers each worker agent supports.
export const AGENT_ACCOUNTS_PROVIDERS: Record<WorkerAgent, readonly AccountProviderName[]> = {
  claude: ['cswap', 'signed-in'],
  codex: ['signed-in'],
  antigravity: ['signed-in'],
};

export type AccountsConfig = Partial<Record<WorkerAgent, AccountProviderName>>;
export type AccountLoginCheck =
  | { provider: AccountProviderName; state: 'read'; accounts: { id: string; status: string }[] }
  | { provider: AccountProviderName; state: 'skipped' | 'failed'; text: string };

export type AccountsProvider = {
  name: AccountProviderName;
  agents: readonly WorkerAgent[];
  read: (agent: WorkerAgent, now: number) => Promise<AgentUsage>;
  check?: (agent: WorkerAgent) => Promise<AccountLoginCheck>;
};

const PROVIDERS: Record<AccountProviderName, AccountsProvider> = {
  cswap,
  'signed-in': signedIn,
};

export const accountsProvider = (name: AccountProviderName): AccountsProvider => PROVIDERS[name];

// The effective accounts provider for agent: the user config's choice when set, else cswap for Claude when cswap is on PATH, else signed-in.
export function pickAccountsProvider(agent: WorkerAgent, configured?: AccountsConfig, path?: string): AccountProviderName {
  const chosen = configured && Object.hasOwn(configured, agent) ? configured[agent] : undefined;
  if (chosen !== undefined) return chosen;
  if (agent === 'claude' && program('cswap', path)) return 'cswap';
  return 'signed-in';
}
