// PreToolUse guard entrypoint, in Node built-ins only: the guard loads inside the try, so a guard that cannot load or decide refuses
// the call, as Claude Code's and Codex's deny. Claude Code blocks on a failed hook only through onFailure, Codex continues the call,
// and Antigravity's adapter and OpenCode's shim map this deny to their own. The stderr line is what `cedarloom doctor` reports.
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Agent } from '@cedarloom/hosts/registry';

// Read before the guard loads, so a failed load never leaves the agent's input unread; its own failure surfaces in the guard's read.
const input = text(process.stdin);
input.catch(() => {});
// locked: the locked settings file, where the lock of an administrator runs this hook (docs/plugins/guard.md#lock-the-guard); environment: the file
// descriptor that gives the session's variables there.
const { values: { agent, locked, environment } } = parseArgs({ args: process.argv.slice(2), options: { agent: { type: 'string' }, locked: { type: 'string' }, environment: { type: 'string' } }, strict: false });
try {
  // The locked guard loads code from its own folder alone.
  if (locked === undefined) await import('@cedarloom/shared/compile-cache').catch(() => {});
  const env = environment === undefined ? process.env : (await import('@cedarloom/guard/locked')).sessionEnv(Number(environment));
  const { runGuard } = await import('@cedarloom/guard/guard-core');
  const { stdout, stderr } = await runGuard(() => input, { argv: process.argv.slice(2), env, locked: locked === undefined ? undefined : String(locked) });
  if (stderr) process.stderr.write(stderr);
  if (stdout) process.stdout.write(stdout);
} catch (error) {
  const cause = String(error instanceof Error ? error.message : error).split('\n')[0];
  // Without the trailing separator, which on Windows would escape the closing quote.
  const clone = resolve(fileURLToPath(new URL('../../', import.meta.url)));
  // A host that loads a clone of the stable branch, which cedarloom update does not touch, repairs that clone. A registry that cannot load
  // names no host, so both are said.
  const repair = locked !== undefined ? 'the update steps of `cedarloom guard lock` as an administrator' : await import('@cedarloom/hosts/registry').then(
    ({ HOSTS, DEFAULT_AGENT }) => (HOSTS[(agent ?? DEFAULT_AGENT) as Agent].install('stable')[0]?.startsWith('git clone') ? `\`git -C "${clone}" restore . && git -C "${clone}" pull\`` : '`cedarloom update`'),
  ).catch(() => `\`cedarloom update\`, or in a clone \`git -C "${clone}" restore . && git -C "${clone}" pull\`,`);
  const reason = `CedarLoom guard could not run (${cause}), so the call is refused. Run ${repair} to repair it. [guard-error]`;
  await input.catch(() => {});
  process.stderr.write(`cedarloom: ${reason}\n`);
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  // The newest failure, for the watcher's log and `cedarloom doctor` (packages/shared/src/state.mts stateFolder, which this file cannot import):
  // the owner learns of it without reading the agent's output. The call is refused whether or not it is written. A new file renamed
  // over it, so the watcher never reads half of one and a link or pipe at its path is replaced, not followed. It loads the shared helper only
  // here: a guard whose module tree is broken still refuses, and then writes no record.
  // The lock's own fault is an administrator's to repair, and doctor tries the lock itself.
  if (locked === undefined) try {
    const set = process.env['XDG_STATE_HOME'], own = process.env['CEDARLOOM_STATE_DIR'];
    const folder = join(own && isAbsolute(own) ? own : join(set && isAbsolute(set) ? set : join(process.env['HOME'] || homedir(), '.local', 'state'), 'cedarloom'), 'watcher');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const { writeFileAtomic } = await import('@cedarloom/shared/atomic-write');
    writeFileAtomic(join(folder, 'guard-failure.json'), `${JSON.stringify({ at: new Date().toISOString(), agent: typeof agent === 'string' && agent ? agent : 'claude', cause })}\n`);
  } catch { /* the refusal above stands */ }
}
