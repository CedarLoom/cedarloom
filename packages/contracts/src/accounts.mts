// The accounts providers (docs/providers/accounts.md, docs/decisions/0011-extensions.md): one capability for reading account usage
// and login health, picking a worker account by pace and wrapping a worker command per worker agent. cswap manages the Claude
// account pool; signed-in reads each agent's signed-in account through its agent provider; an approved extension's accounts
// provider, <extension id>/<provider>, serves any agent (extension.mts). registry.mts holds the implementations by name.
import { program } from '@cedarloom/shared/git';
import type { AgentUsage, Lines } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';

export const ACCOUNTS_PROVIDERS = ['cswap', 'signed-in'] as const;
export type BuiltInAccountsProvider = (typeof ACCOUNTS_PROVIDERS)[number];
// A built-in accounts provider, or an extension's as <extension id>/<provider>.
export type AccountProviderName = BuiltInAccountsProvider | `${string}/${string}`;
// An account id an accounts provider may name: it reaches a session provider's --account.
export const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

// Which built-in accounts providers each worker agent supports.
export const AGENT_ACCOUNTS_PROVIDERS: Record<Agent, readonly BuiltInAccountsProvider[]> = {
  claude: ['cswap', 'signed-in'],
  codex: ['signed-in'],
  antigravity: ['signed-in'],
  opencode: ['signed-in'],
  copilot: ['signed-in'],
};

export type AccountsConfig = Partial<Record<Agent, AccountProviderName>>;
export type AccountLoginCheck =
  | { provider: AccountProviderName; state: 'read'; accounts: { id: string; status: string }[] }
  | { provider: AccountProviderName; state: 'skipped' | 'failed'; text: string };
// A picked account from an accounts provider: id is the provider's account identifier; active is true when it is already the active
// default login (so cswap run --require-session would refuse and plain claude runs on it directly); provider: the accounts provider
// that picked it, whose wrap launches the worker on it.
export type Pick = { id: string; active: boolean };
export type PickedAccount = Pick & { provider: AccountProviderName };
export type PickOptions = { model?: string; lines?: Lines; now?: number; running?: Partial<Record<string, number>> };
export type WrappedCommand = { file: string; args: string[] };

export type AccountsProvider = {
  name: AccountProviderName;
  agents: readonly Agent[];
  read: (agent: Agent, now: number) => Promise<AgentUsage>;
  check?: (agent: Agent) => Promise<AccountLoginCheck>;
  pick?: (usage: AgentUsage, options?: PickOptions) => Pick | null;
  wrap?: (account: string, args: string[], path?: string) => WrappedCommand;
};

// The effective accounts provider for agent: the user config's choice when set, else cswap for Claude when cswap is on PATH, else signed-in.
export function pickAccountsProvider(agent: Agent, configured?: AccountsConfig, path?: string): AccountProviderName {
  const chosen = configured && Object.hasOwn(configured, agent) ? configured[agent] : undefined;
  if (chosen !== undefined) return chosen;
  if (agent === 'claude' && program('cswap', path)) return 'cswap';
  return 'signed-in';
}
