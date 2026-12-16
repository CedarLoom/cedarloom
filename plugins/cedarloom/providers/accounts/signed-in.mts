// The signed-in accounts provider (docs/providers/accounts.md): reads each worker agent's signed-in account through its agent
// provider.
import { agent, WORKERS, type WorkerAgent } from '../agent/contract.mts';
import type { AccountsProvider } from './contract.mts';

export const signedIn = {
  name: 'signed-in',
  agents: WORKERS,
  read: (agentName: WorkerAgent, now: number) => agent(agentName).readUsage(now),
} satisfies AccountsProvider;
