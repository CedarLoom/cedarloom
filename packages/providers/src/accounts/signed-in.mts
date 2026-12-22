// The signed-in accounts provider (docs/providers/accounts.md): reads each worker agent's signed-in account through its agent
// provider.
import { agent } from '@cedarloom/hosts/agent/contract';
import { AGENTS, type Agent } from '@cedarloom/hosts/registry';
import type { AccountsProvider } from '@cedarloom/contracts/accounts';

export const signedIn = {
  name: 'signed-in',
  agents: AGENTS,
  read: (agentName: Agent, now: number) => agent(agentName).readUsage(now),
} satisfies AccountsProvider;
