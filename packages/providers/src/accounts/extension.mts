// The accounts provider of an approved extension, <extension id>/<provider> (docs/providers/accounts.md#extension-providers): each
// call runs packages/extensions/src/accounts.mts as a child process, which verifies the extension, runs its subcommand and checks the answer; this
// layer never imports the extensions layer. read and check never throw: a failed read holds the agent's starts; pick throws a failure
// that names the provider, and wrap one its caller names it in (packages/providers/src/session/worker.mts wrapped).
import { execFile, execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { AGENTS, type Agent } from '@cedarloom/hosts/registry';
import type { AgentUsage } from '@cedarloom/hosts/agent/contract';
import type { AccountLoginCheck, AccountProviderName, AccountReading, AccountsProvider, Pick, PickOptions, WrappedCommand } from '@cedarloom/contracts/accounts';

const BRIDGE = fileURLToPath(new URL('../../../extensions/src/accounts.mts', import.meta.url));
// The bridge's own run: 5 seconds past the extension's timeout (packages/extensions/src/accounts.mts READ_MS and PICK_MS), which ends it first.
const OPTIONS = { encoding: 'utf8', cwd: homedir(), killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true } as const;
const timeout = (sub: string) => (sub === 'read' || sub === 'check' ? 18_000 : 15_000);

// Why a bridge run failed, in one line of at most 500 characters: the last line of its stderr, where the bridge prints its reason,
// else how it ended; never the error's message, which holds the command line and so the input.
const why = (e: unknown) => {
  const line = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1)?.trim() ?? '';
  if (line) return line.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 500);
  const { code, signal, status } = e as { code?: unknown; signal?: unknown; status?: unknown };
  if (code === 'ETIMEDOUT' || signal) return `it ran past its time or ended with ${String(signal ?? 'SIGKILL')}`;
  if (typeof code === 'string') return `it did not run (${code})`;
  const exit = typeof status === 'number' ? status : code;
  return typeof exit === 'number' ? `it exited with ${exit}` : 'it printed no JSON';
};
const args = (sub: string, name: string, input: unknown) => [BRIDGE, sub, name, JSON.stringify(input)];

const run = (sub: string, name: string, input: unknown) => new Promise<Record<string, unknown>>((done, fail) => {
  execFile(process.execPath, args(sub, name, input), { ...OPTIONS, timeout: timeout(sub), env: process.env }, (e, stdout, stderr) => {
    if (e) fail(Object.assign(e, { stderr }));
    else { try { done(JSON.parse(stdout)); } catch (p) { fail(p); } }
  });
});
const runSync = (sub: string, name: string, input: unknown): Record<string, unknown> => {
  try {
    return JSON.parse(execFileSync(process.execPath, args(sub, name, input), { ...OPTIONS, timeout: timeout(sub), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })) as Record<string, unknown>;
  } catch (e) {
    throw new Error(why(e));
  }
};
const picked = (name: string, input: unknown) => {
  try {
    return runSync('pick', name, input)['account'] as Pick | null;
  } catch (e) {
    throw new Error(`accounts provider ${name} pick failed: ${(e as Error).message}`);
  }
};

export const extensionAccounts = (name: AccountProviderName): AccountsProvider => ({
  name,
  agents: AGENTS,
  read: (agent: Agent, now: number) => run('read', name, { agent, now, profiles: true }).then(
    (out) => out as AccountReading,
    // A provider the owner chose that cannot answer holds the agent's starts, rather than run them on another account.
    (e: unknown) => ({ agent, reader: name, state: 'unknown', why: `accounts provider ${name} read failed: ${why(e)}`, hold: true }),
  ),
  check: (agent: Agent) => run('check', name, { agent }).then(
    (out) => out as AccountLoginCheck,
    (e: unknown) => ({ provider: name, state: 'failed', text: `accounts provider ${name} check failed: ${why(e)}` }),
  ),
  // The resolved config's lines also name their config layer, which the schema's lines do not hold.
  pick: (usage: AgentUsage, { lines, ...options }: PickOptions = {}) =>
    usage.state === 'read' && usage.reader === name ? picked(name, { usage, options: { ...options, ...(lines ? { lines: { fiveHour: lines.fiveHour, weekly: lines.weekly } } : {}) } }) : null,
  wrap: (account: string, argv: string[], interactive = false) => runSync('wrap', name, { account, args: argv, ...(interactive ? { interactive } : {}) }) as WrappedCommand,
});
