// The accounts provider of an approved extension, <extension id>/<provider> (docs/providers/accounts.md#extension-providers): each
// call runs extensions/accounts.mts as a child process, which verifies the extension, runs its subcommand and checks the answer; this
// layer never imports the extensions layer. read and check never throw; pick throws a failure that names the provider, and wrap one
// its caller names it in (providers/session/plain.mts wrapped).
import { execFile, execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { AGENTS, type AgentUsage, type Agent } from '../agent/contract.mts';
import type { AccountLoginCheck, AccountProviderName, AccountsProvider, Pick, PickOptions, WrappedCommand } from './contract.mts';

const BRIDGE = fileURLToPath(new URL('../../extensions/accounts.mts', import.meta.url));
// The bridge's own run, past the extension's timeout (extensions/run.mts), which ends it first.
const BRIDGE_MS = 60_000;
const OPTIONS = { encoding: 'utf8', cwd: homedir(), timeout: BRIDGE_MS, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true } as const;

// Why a bridge run failed: its stderr's reason, else the error's.
const why = (e: unknown) => {
  const stderr = String((e as { stderr?: unknown }).stderr ?? '').trim();
  return stderr || (e as Error).message;
};
const args = (sub: string, name: string, input: unknown) => [BRIDGE, sub, name, JSON.stringify(input)];

const run = (sub: string, name: string, input: unknown) => new Promise<Record<string, unknown>>((done, fail) => {
  execFile(process.execPath, args(sub, name, input), { ...OPTIONS, env: process.env }, (e, stdout, stderr) => {
    if (e) fail(Object.assign(e, { stderr }));
    else { try { done(JSON.parse(stdout)); } catch (p) { fail(p); } }
  });
});
const runSync = (sub: string, name: string, input: unknown): Record<string, unknown> => {
  try {
    return JSON.parse(execFileSync(process.execPath, args(sub, name, input), { ...OPTIONS, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })) as Record<string, unknown>;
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
  read: (agent: Agent, now: number) => run('read', name, { agent, now }).then(
    (out) => out as AgentUsage,
    (e: unknown) => ({ agent, reader: name, state: 'unknown', why: `accounts provider ${name} read failed: ${why(e)}` }),
  ),
  check: (agent: Agent) => run('check', name, { agent }).then(
    (out) => out as AccountLoginCheck,
    (e: unknown) => ({ provider: name, state: 'failed', text: `accounts provider ${name} check failed: ${why(e)}` }),
  ),
  pick: (usage: AgentUsage, options?: PickOptions) =>
    usage.state === 'read' && usage.reader === name ? picked(name, { usage, options: options ?? {} }) : null,
  wrap: (account: string, argv: string[]) => runSync('wrap', name, { account, args: argv }) as WrappedCommand,
});
