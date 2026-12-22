import assert from 'node:assert/strict';
import { hookConfig } from '@cedarloom/config/hook-config';
import { runGuard } from '../src/guard-core.mts';

let cachedDefault: Awaited<ReturnType<typeof hookConfig>>;
let cachedKey: string | undefined;

async function defaultLoaded() {
  const key = `${process.cwd()}\0${process.env['XDG_CONFIG_HOME'] ?? ''}\0${process.env['HOME'] ?? ''}`;
  if (cachedKey !== key) {
    cachedDefault = await hookConfig('guard', '.', process.env, true);
    cachedKey = key;
  }
  return cachedDefault;
}

async function withEnv<T>(overrides: Record<string, string | undefined> | undefined, replace: boolean, fn: () => Promise<T>) {
  if (!overrides) return fn();
  const prev = { ...process.env };
  if (replace) {
    for (const k of Object.keys(process.env)) {
      if (!Object.hasOwn(overrides, k)) delete process.env[k];
    }
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!Object.hasOwn(prev, k)) delete process.env[k];
    }
    for (const [k, v] of Object.entries(prev)) process.env[k] = v;
  }
}

function parseDeny(stdout: string, context: string): string | null {
  if (stdout === '') return null;
  const out = JSON.parse(stdout).hookSpecificOutput;
  assert.ok(out, `expected hookSpecificOutput deny, got: ${stdout}`);
  assert.equal(out.permissionDecision, 'deny', context);
  return out.permissionDecisionReason;
}

// The hook's deny reason for one tool input JSON, or null when it lets the call through.
export async function decideHook(input: string, options: { env?: NodeJS.ProcessEnv; replaceEnv?: boolean; cwd?: string; argv?: string[] } = {}) {
  const { env, replaceEnv = false, cwd, argv } = options;
  if (!env && !cwd && !argv) {
    const { stdout } = await runGuard(input, { loaded: await defaultLoaded() });
    return parseDeny(stdout, input);
  }
  return withEnv(env, replaceEnv, async () => {
    const merged = replaceEnv ? env! : (env ? { ...process.env, ...env } : process.env);
    const { stdout } = await runGuard(input, { env: merged, cwd: cwd!, argv: argv! });
    return parseDeny(stdout, input);
  });
}

export async function guardCommand(command: string, env?: NodeJS.ProcessEnv, tool = 'Bash') {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } });
  const run = async () => {
    const { stdout } = env
      ? await runGuard(input, { env: { ...process.env, ...env } })
      : await runGuard(input, { loaded: await defaultLoaded() });
    return parseDeny(stdout, command);
  };
  return withEnv(env, false, run);
}

export async function refusesAll(commands: string[], env?: NodeJS.ProcessEnv) {
  for (const command of commands) assert.notEqual(await guardCommand(command, env), null, command);
}

export async function passesAll(commands: string[], env?: NodeJS.ProcessEnv) {
  for (const command of commands) assert.equal(await guardCommand(command, env), null, command);
}
