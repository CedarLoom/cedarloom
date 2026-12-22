// The command of the accounts providers (registry.mts): reads account usage and login health per worker agent through the
// configured accounts provider (cswap, signed-in or an extension's).
// Usage: node run.mts read [--provider <agent>=<name>]... <claude | codex | antigravity>...
//        node run.mts check [--provider <agent>=<name>]... <claude | codex | antigravity>
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { help } from '../../core/help.mts';
import { AGENTS, type AgentUsage, type Agent } from '../agent/contract.mts';
import { AGENT_ACCOUNTS_PROVIDERS, pickAccountsProvider, type AccountLoginCheck, type AccountProviderName, type AccountsConfig } from './contract.mts';
import { accountsProvider } from './registry.mts';

const USAGE = 'usage: node run.mts read [--provider <agent>=<name>]... <claude | codex | antigravity>... | node run.mts check [--provider <agent>=<name>]... <claude | codex | antigravity>';
// The whole reading, run as its own process, ends within READ_MS.
const READ_MS = 20_000;
const SELF = fileURLToPath(import.meta.url);

// The reading of one agent through its accounts provider. Never throws.
export const readAccount = (name: Agent, configured?: AccountsConfig, now = Date.now()): Promise<AgentUsage> =>
  accountsProvider(pickAccountsProvider(name, configured)).read(name, now);

// The login check of one agent through its accounts provider. Never throws.
export function checkAccounts(name: Agent, configured?: AccountsConfig): Promise<AccountLoginCheck> {
  const p = accountsProvider(pickAccountsProvider(name, configured));
  return p.check ? p.check(name) : Promise.resolve({ provider: p.name, state: 'skipped', text: `${p.name} has no login check` });
}

// The readings of agents, each read in parallel in a process of its own so a synchronous caller waits at most READ_MS. Never throws.
export function readAccounts(agents: Agent[], configured?: AccountsConfig): AgentUsage[] {
  if (!agents.length) return [];
  const flags = configured
    ? Object.entries(configured).flatMap(([a, p]) => (p ? ['--provider', `${a}=${p}`] : []))
    : [];
  try {
    const read = JSON.parse(execFileSync(process.execPath, [SELF, 'read', ...flags, ...agents], { encoding: 'utf8', cwd: homedir(), env: process.env, stdio: ['ignore', 'pipe', 'ignore'], timeout: READ_MS, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true }));
    if (Array.isArray(read) && read.length === agents.length) return read as AgentUsage[];
  } catch { /* each agent reads unknown below */ }
  // An agent on an extension's accounts provider holds its starts, as a failed read of that provider does (extension.mts).
  return agents.map((a) => ({ agent: a, reader: 'providers/accounts/run.mts', state: 'unknown', why: 'the accounts readers failed', ...(configured?.[a]?.includes('/') ? { hold: true as const } : {}) }));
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
    // An extension's <extension id>/<provider>, which extensions/accounts.mts checks, or a built-in one the agent supports.
    if (!p.includes('/') && !(AGENT_ACCOUNTS_PROVIDERS[a] as readonly string[]).includes(p)) return null;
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
