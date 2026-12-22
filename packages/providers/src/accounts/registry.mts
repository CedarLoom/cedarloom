// The accounts providers' registry (docs/providers/accounts.md#contract): the implementation of each name of contract.mts, and the pick
// of a worker account through it.
import type { Agent } from '@cedarloom/hosts/registry';
import type { AgentUsage } from '@cedarloom/hosts/agent/contract';
import { pickAccountsProvider, type AccountProviderName, type AccountsConfig, type AccountsProvider, type BuiltInAccountsProvider, type PickedAccount, type PickOptions } from '@cedarloom/contracts/accounts';
import { cswap } from './cswap.mts';
import { extensionAccounts } from './extension.mts';
import { signedIn } from './signed-in.mts';

export { cswapRoom } from './cswap.mts';

const PROVIDERS: Record<BuiltInAccountsProvider, AccountsProvider> = {
  cswap,
  'signed-in': signedIn,
};

// The accounts provider name names; packages/extensions/src/accounts.mts checks an extension's <extension id>/<provider> where it runs.
export function accountsProvider(name: AccountProviderName): AccountsProvider {
  if (Object.hasOwn(PROVIDERS, name)) return PROVIDERS[name as BuiltInAccountsProvider];
  if (name.includes('/')) return extensionAccounts(name);
  throw new Error(`no accounts provider ${name}`);
}

// Picks the best worker account for agent from its usage reading through its configured accounts provider, or null when the provider
// does not pick accounts or no eligible account has room.
export function pickAccount(agent: Agent, usage: AgentUsage | undefined, configured?: AccountsConfig, options?: PickOptions, path?: string): PickedAccount | null {
  if (!usage) return null;
  const name = pickAccountsProvider(agent, configured, path);
  const picked = accountsProvider(name).pick?.(usage, options);
  return picked ? { ...picked, provider: name } : null;
}
