// Whether the guard hook starts and decides as every agent runs it: `node` from the PATH on its script with a planted shell call, in a
// temporary state folder. Codex runs the call of a hook that cannot start, so a Codex worker's start refuses on a problem, and the
// watcher notices one (packages/watcher/src/poll/machine-checks.mts guardFailures).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { program } from '@cedarloom/shared/git';

const input = (cwd: string) => JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'cedarloom-probe', cwd, tool_name: 'Bash', tool_input: { command: 'gh pr merge 1 --squash' }, permission_mode: 'default' });

// Why the guard hook at script, a plugin copy's hooks/guard/guard.mts, does not run with the agent's args, null where it does: node does
// not start it, it does not exit 0 within 30 seconds, or it refused the call as one it could not check, which its output says even where
// it could keep no record of the failure.
export function guardProblem(script: string, args: string[] = []): string | null {
  const node = program('node');
  if (!node) return 'node is not on the PATH';
  const state = mkdtempSync(join(tmpdir(), 'cedarloom-guard-'));
  try {
    const out = spawnSync(node, [script, ...args], { cwd: state, env: { ...process.env, XDG_STATE_HOME: state, CEDARLOOM_STATE_DIR: '', CLAUDE_PLUGIN_DATA: state }, input: input(state), encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    if (out.error) return `node did not run it: ${out.error.message}`;
    const lines = out.stderr.split('\n').filter(Boolean);
    if (out.status !== 0) return `it exited with ${out.status ?? out.signal}: ${lines.find((l) => /^\w*Error\b/.test(l)) ?? lines[0] ?? 'no error printed'}`;
    if (!`${out.stdout}${out.stderr}`.includes('[guard-error]')) return null;
    return `it could not check a call: ${lines.find((l) => l.includes('[guard-error]')) ?? 'no reason printed'}`;
  } finally { rmSync(state, { recursive: true, force: true }); }
}
