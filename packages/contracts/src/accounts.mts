// The accounts providers (docs/providers/accounts.md, docs/decisions/0011-extensions.md): one capability for reading account usage
// and login health, picking a worker account by pace and wrapping a worker command per worker agent. signed-in reads each agent's
// signed-in account through its agent provider; an approved extension's accounts provider, <extension id>/<provider>, serves any
// agent (packages/providers/src/accounts/extension.mts). packages/providers/src/accounts/registry.mts holds the implementations by name.
import type { AgentUsage, Lines } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';

export const ACCOUNTS_PROVIDERS = ['signed-in'] as const;
export type BuiltInAccountsProvider = (typeof ACCOUNTS_PROVIDERS)[number];
// A built-in accounts provider, or an extension's as <extension id>/<provider>.
export type AccountProviderName = BuiltInAccountsProvider | `${string}/${string}`;
// An account id an accounts provider may name: it reaches a session provider's --account.
export const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export type AccountsConfig = Partial<Record<Agent, AccountProviderName>>;
// A reading as its provider gives it. profiles: the folders that hold one Claude Code config folder per session profile, from an extension.
export type AccountReading = AgentUsage & { profiles?: string[] };
export type AccountLoginCheck =
  | { provider: AccountProviderName; state: 'read'; accounts: { id: string; status: string }[] }
  | { provider: AccountProviderName; state: 'skipped' | 'failed'; text: string };
// A picked account from an accounts provider: id is the provider's account identifier; active is true when it is already the active
// default login, on which the plain claude runs with no wrap; provider: the accounts provider that picked it, whose wrap launches the
// worker on it.
export type Pick = { id: string; active: boolean };
export type PickedAccount = Pick & { provider: AccountProviderName };
export type PickOptions = { model?: string; lines?: Lines; now?: number; running?: Partial<Record<string, number>> };
export type WrappedCommand = { file: string; args: string[] };

// The sign-in of an agent's own system account. why: why it is unread; command: what a person runs in a terminal; app: whether cedarloom
// sign-in can run it for them.
export type SignIn = { state: 'signed-in' | 'signed-out' | 'not-installed' | 'unread'; why?: string; command: string; app: boolean };

export type AccountsProvider = {
  name: AccountProviderName;
  agents: readonly Agent[];
  read: (agent: Agent, now: number) => Promise<AccountReading>;
  check?: (agent: Agent) => Promise<AccountLoginCheck>;
  // The sign-in of the agent of a reading, where the provider reads the agent's own account.
  signIn?: (reading: AgentUsage) => Promise<SignIn>;
  pick?: (usage: AgentUsage, options?: PickOptions) => Pick | null;
  // interactive: a person runs the command later, when account may be the active one.
  wrap?: (account: string, args: string[], interactive?: boolean) => WrappedCommand;
};

// The effective accounts provider for agent: the user config's choice when set, else signed-in.
export const pickAccountsProvider = (agent: Agent, configured: AccountsConfig = {}): AccountProviderName =>
  (Object.hasOwn(configured, agent) ? configured[agent] : undefined) ?? 'signed-in';
