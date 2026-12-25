// Accounts: the provider that reads each agent's account usage (accounts) and the usage lines (usage).
import { type AccountProviderName, type AccountsConfig, ACCOUNTS_PROVIDERS, pickAccountsProvider } from '@cedarloom/contracts/accounts';
import { EXTENSION_PROVIDER, ID } from '@cedarloom/contracts/names';
import { type Agent, AGENTS } from '@cedarloom/hosts/registry';
import { fields, type Layers, named, pattern, ruled, type Schema } from './values.mts';

// The used percent of an account's 5-hour and weekly windows at which the watcher starts no more workers on it, by default, for each
// agent with a usage reader (AGENTS of packages/hosts/src/agent/contract.mts).
const USAGE_LINES = { fiveHour: 90, weekly: 95 };
const RANGE = { usageLine: [1, 100] } as const;
export type AccountSettings = {
  accounts: Record<Agent, { provider: AccountProviderName; layer: 'user' | 'default' }>;
  usage: { lines: Record<Agent, { fiveHour: number; weekly: number; layer: 'user' | 'default' }> };
};

export const resolveAccounts = ({ user }: Layers): AccountSettings => ({
  accounts: Object.fromEntries(AGENTS.map((agent) => {
    const set = (user['accounts'] as AccountsConfig | undefined)?.[agent];
    return [agent, { provider: pickAccountsProvider(agent, { [agent]: set }), layer: set === undefined ? 'default' : 'user' }];
  })) as AccountSettings['accounts'],
  usage: { lines: Object.fromEntries(AGENTS.map((agent) => {
    const set = (user['usage'] as { lines?: Record<string, Partial<typeof USAGE_LINES>> } | undefined)?.lines?.[agent];
    return [agent, { fiveHour: set?.fiveHour ?? USAGE_LINES.fiveHour, weekly: set?.weekly ?? USAGE_LINES.weekly, layer: set?.fiveHour !== undefined || set?.weekly !== undefined ? 'user' : 'default' }];
  })) as AccountSettings['usage']['lines'] },
});

// Extracts the per-agent accounts provider map from a resolved config's accounts section.
export const accountsMap = (accounts?: AccountSettings['accounts']): AccountsConfig | undefined =>
  accounts ? Object.fromEntries(AGENTS.map((a) => [a, accounts[a].provider])) as AccountsConfig : undefined;

// The name of an extension alone gets the form it takes when its provider has the same name.
const providerRule = (provider: unknown) =>
  `must be ${ACCOUNTS_PROVIDERS.join(', ')} or an accounts provider of an approved extension, <extension id>/<provider>${typeof provider === 'string' && ID.test(provider) ? `, such as ${provider}/${provider}` : ''}`;

const AGENT_TITLES: Record<Agent, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode', copilot: 'Copilot CLI' };
const WINDOW_TITLES: Record<keyof typeof USAGE_LINES, string> = { fiveHour: 'Five-hour window', weekly: 'Weekly window' };
export const accountForms = (): Record<string, Schema> => ({
  accounts: named('Account usage readers', fields(Object.fromEntries(AGENTS.map((agent) => [agent, named(`${AGENT_TITLES[agent]} usage reader`, ruled(providerRule, { anyOf: [{ enum: [...ACCOUNTS_PROVIDERS] }, pattern(EXTENSION_PROVIDER, 'An accounts provider of an approved extension, <extension id>/<provider>.')], description: `The accounts provider that reads ${agent} account usage.` }))])), 'The accounts provider per worker agent.')),
  usage: named('Account usage limits', fields({ lines: named('Usage limits per agent', fields(Object.fromEntries(AGENTS.map((agent) => [agent, named(`${AGENT_TITLES[agent]} limits`, fields(Object.fromEntries(Object.entries(USAGE_LINES).map(([w, pct]) => [w, named(WINDOW_TITLES[w as keyof typeof USAGE_LINES], ruled(`must be a percent from ${RANGE.usageLine[0]} to ${RANGE.usageLine[1]}`, { type: 'number', minimum: RANGE.usageLine[0], maximum: RANGE.usageLine[1], default: pct, description: `The used percent of the ${w} window at which the watcher starts no more workers.` }))])), `The ${agent} account's lines.`))])), 'The usage lines per agent.')) }, 'The usage of this machine\'s accounts.')),
});
