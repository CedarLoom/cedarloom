// Accounts: the provider that reads each agent's account usage (accounts) and the usage lines (usage).
import { type AccountProviderName, type AccountsConfig, AGENT_ACCOUNTS_PROVIDERS, pickAccountsProvider } from '@cedarloom/contracts/accounts';
import { EXTENSION_PROVIDER } from '@cedarloom/contracts/names';
import { type Agent, AGENTS } from '@cedarloom/hosts/registry';
import { entries, fields, isObject, type Layers, pattern, type Schema, unknownKeys } from './values.mts';

// The used percent of an account's 5-hour and weekly windows at which the watcher starts no more workers on it, by default, for each
// agent with a usage reader (AGENTS of packages/hosts/src/agent/contract.mts).
const USAGE_LINES = { fiveHour: 90, weekly: 95 };
const RANGE = { usageLine: [1, 100] } as const;
export type AccountSettings = {
  accounts: Record<Agent, { provider: AccountProviderName; layer: 'user' | 'default' }>;
  usage: { lines: Record<Agent, { fiveHour: number; weekly: number; layer: 'user' | 'default' }> };
};

export function accountErrors(doc: Record<string, unknown>): string[] {
  const found: string[] = [];
  const accounts = doc['accounts'];
  if (accounts !== undefined) {
    const badAgents = unknownKeys(accounts, 'accounts', [...AGENTS]);
    found.push(...badAgents);
    for (const [agent, provider] of badAgents.length ? [] : entries(accounts as Record<string, unknown>)) {
      const allowed = AGENT_ACCOUNTS_PROVIDERS[agent as Agent];
      if (typeof provider !== 'string' || !((allowed as readonly string[]).includes(provider) || EXTENSION_PROVIDER.test(provider))) found.push(`accounts.${agent}: must be one of ${allowed.join(', ')}, or an accounts provider of an approved extension, <extension id>/<provider>`);
    }
  }
  const usage = doc['usage'];
  if (usage !== undefined) {
    const bad = unknownKeys(usage, 'usage', ['lines']);
    const lines = isObject(usage) ? usage['lines'] : undefined;
    if (bad.length || lines === undefined) found.push(...bad);
    else {
      const badAgents = unknownKeys(lines, 'usage.lines', [...AGENTS]);
      found.push(...badAgents);
      for (const [agent, entry] of badAgents.length ? [] : entries(lines as Record<string, unknown>)) {
        const badLines = unknownKeys(entry, `usage.lines.${agent}`, ['fiveHour', 'weekly']);
        found.push(...badLines);
        if (!badLines.length) for (const [key, pct] of entries(entry as Record<string, unknown>)) if (!(typeof pct === 'number' && pct >= RANGE.usageLine[0] && pct <= RANGE.usageLine[1])) found.push(`usage.lines.${agent}.${key}: must be a percent from ${RANGE.usageLine[0]} to ${RANGE.usageLine[1]}`);
      }
    }
  }
  return found;
}

export const resolveAccounts = ({ user, env }: Layers): AccountSettings => ({
  accounts: Object.fromEntries(AGENTS.map((agent) => {
    const set = (user['accounts'] as AccountsConfig | undefined)?.[agent];
    const configured = set === undefined ? undefined : ({ [agent]: set } as AccountsConfig);
    return [agent, { provider: pickAccountsProvider(agent, configured, env['PATH'] ?? ''), layer: set === undefined ? 'default' : 'user' }];
  })) as AccountSettings['accounts'],
  usage: { lines: Object.fromEntries(AGENTS.map((agent) => {
    const set = (user['usage'] as { lines?: Record<string, Partial<typeof USAGE_LINES>> } | undefined)?.lines?.[agent];
    return [agent, { fiveHour: set?.fiveHour ?? USAGE_LINES.fiveHour, weekly: set?.weekly ?? USAGE_LINES.weekly, layer: set?.fiveHour !== undefined || set?.weekly !== undefined ? 'user' : 'default' }];
  })) as AccountSettings['usage']['lines'] },
});

// Extracts the per-agent accounts provider map from a resolved config's accounts section.
export const accountsMap = (accounts?: AccountSettings['accounts']): AccountsConfig | undefined =>
  accounts ? Object.fromEntries(AGENTS.map((a) => [a, accounts[a].provider])) as AccountsConfig : undefined;

export const accountForms = (): Record<string, Schema> => ({
  accounts: fields(Object.fromEntries(AGENTS.map((agent) => [agent, { anyOf: [{ enum: [...AGENT_ACCOUNTS_PROVIDERS[agent]] }, pattern(EXTENSION_PROVIDER, 'An accounts provider of an approved extension, <extension id>/<provider>.')], description: `The accounts provider that reads ${agent} account usage.` }])), 'The accounts provider per worker agent.'),
  usage: fields({ lines: fields(Object.fromEntries(AGENTS.map((agent) => [agent, fields(Object.fromEntries(Object.entries(USAGE_LINES).map(([w, pct]) => [w, { type: 'number', minimum: RANGE.usageLine[0], maximum: RANGE.usageLine[1], default: pct, description: `The used percent of the ${w} window at which the watcher starts no more workers.` }])), `The ${agent} account's lines.`)])), 'The usage lines per agent.') }, 'The usage of this machine\'s accounts.'),
});
