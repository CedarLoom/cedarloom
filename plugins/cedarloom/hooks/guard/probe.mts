// Whether the guard hook starts and decides as every agent runs it: `node` from the PATH on guard.mts with a planted shell call, in a
// temporary state folder. Codex runs the call of a hook that cannot start, so a Codex worker's start refuses on a problem, and the
// watcher notices one (watcher/cedarloom.mts guardFailures).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { program } from '../../core/git.mts';

// This plugin copy's folder.
const OWN = fileURLToPath(new URL('../../', import.meta.url));
const input = (cwd: string) => JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'cedarloom-probe', cwd, tool_name: 'Bash', tool_input: { command: 'gh pr merge 1 --squash' }, permission_mode: 'default' });

// Why the guard hook of the plugin copy in folder does not run with the agent's args, null where it does: node does not start it, it
// does not exit 0 within 30 seconds, or it refused the call as one it could not check, which guard.mts keeps in the temporary state
// folder's guard-failure.json.
export function guardProblem(folder = OWN, args: string[] = []): string | null {
  const node = program('node');
  if (!node) return 'node is not on the PATH';
  const state = mkdtempSync(join(tmpdir(), 'cedarloom-guard-'));
  try {
    const out = spawnSync(node, [join(folder, 'hooks', 'guard', 'guard.mts'), ...args],{ cwd: state, env: { ...process.env, XDG_STATE_HOME: state, CEDARLOOM_STATE_DIR: '', CLAUDE_PLUGIN_DATA: state }, input: input(state), encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    if (out.error) return `node did not run it: ${out.error.message}`;
    const lines = out.stderr.split('\n').filter(Boolean);
    if (out.status !== 0) return `it exited with ${out.status ?? out.signal}: ${lines.find((l) => /^\w*Error\b/.test(l)) ?? lines[0] ?? 'no error printed'}`;
    let failure: unknown;
    try { failure = JSON.parse(readFileSync(join(state, 'cedarloom', 'watcher', 'guard-failure.json'), 'utf8')); } catch { return null; }
    return `it could not check a call: ${String((failure as { cause?: unknown } | null)?.cause)}`;
  } finally { rmSync(state, { recursive: true, force: true }); }
}
