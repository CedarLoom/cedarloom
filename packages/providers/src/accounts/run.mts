// The command of the accounts providers (registry.mts): reads account usage and login health per worker agent through the
// configured accounts provider (signed-in or an extension's).
// Usage: node run.mts read [--provider <agent>=<name>]... <claude | codex | antigravity>...
//        node run.mts check [--provider <agent>=<name>]... <claude | codex | antigravity>
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { help } from '@cedarloom/shared/help';
import { AGENTS, type Agent } from '@cedarloom/hosts/registry';
import { type AgentUsage } from '@cedarloom/hosts/agent/contract';
import { ACCOUNTS_PROVIDERS, pickAccountsProvider, type AccountLoginCheck, type AccountProviderName, type AccountsConfig } from '@cedarloom/contracts/accounts';
import { settleProfiles } from './profiles.mts';
import { accountsProvider } from './registry.mts';

const USAGE = 'usage: node run.mts read [--provider <agent>=<name>]... <claude | codex | antigravity>... | node run.mts check [--provider <agent>=<name>]... <claude | codex | antigravity>';
const SELF = fileURLToPath(import.meta.url);

// The reading of one agent through its accounts provider, its session profile folders kept (settleProfiles). Never throws.
export async function readAccount(name: Agent, configured?: AccountsConfig, now = Date.now()): Promise<AgentUsage> {
  const provider = accountsProvider(pickAccountsProvider(name, configured));
  return settleProfiles(provider.name, await provider.read(name, now));
}

// The login check of one agent through its accounts provider. Never throws.
export function checkAccounts(name: Agent, configured?: AccountsConfig): Promise<AccountLoginCheck> {
  const p = accountsProvider(pickAccountsProvider(name, configured));
  return p.check ? p.check(name) : Promise.resolve({ provider: p.name, state: 'skipped', text: `${p.name} has no login check` });
}

function parseCli(argv: string[]): { command: 'read' | 'check'; configured: AccountsConfig; agents: Agent[] } | null {
  const [command, ...rest] = argv;
  if (command !== 'read' && command !== 'check') return null;
  let parsed;
  try { parsed = parseArgs({ args: rest, allowPositionals: true, options: { provider: { type: 'string', multiple: true } } }); } catch { return null; }
  const configured: AccountsConfig = {};
  for (const value of parsed.values.provider ?? []) {
    const eq = value.indexOf('=');
    if (eq <= 0) return null;
    const a = value.slice(0, eq) as Agent;
    const p = value.slice(eq + 1) as AccountProviderName;
    if (!(AGENTS as readonly string[]).includes(a)) return null;
    // An extension's <extension id>/<provider>, which packages/extensions/src/accounts.mts checks, or a built-in one.
    if (!p.includes('/') && !(ACCOUNTS_PROVIDERS as readonly string[]).includes(p)) return null;
    if (Object.hasOwn(configured, a)) return null;
    configured[a] = p;
  }
  if (!parsed.positionals.every((a) => (AGENTS as readonly string[]).includes(a))) return null;
  const agents = parsed.positionals as Agent[];
  if (!agents.length) return null;
  if (command === 'check' && agents.length !== 1) return null;
  return { command, configured, agents };
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const parsed = parseCli(process.argv.slice(2));
  if (!parsed) {
    console.error(USAGE);
    process.exit(2);
  }
  if (parsed.command === 'check') {
    console.log(JSON.stringify(await checkAccounts(parsed.agents[0]!, parsed.configured)));
  } else {
    console.log(JSON.stringify(await Promise.all(parsed.agents.map((a) => readAccount(a, parsed.configured)))));
  }
}
