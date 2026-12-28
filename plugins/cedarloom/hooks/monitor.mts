// SessionStart hook of the monitor: while monitor.scripts is on, appends one line to sessions.jsonl in the state folder with the
// session id, its repository, which the usage scan groups sessions by, and the hash of its inventory (docs/monitor.md#inventory). The mishap-log prompt line is owned by the cedarloom-skills plugin's kaizen hook.
import { appendFileSync, mkdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { withLock } from '@cedarloom/shared/lock';
import { stateFolder } from '@cedarloom/shared/state';

await import('@cedarloom/shared/compile-cache').catch(() => {});
const { hookConfig } = await import('@cedarloom/config/hook-config');
const loaded = await hookConfig('monitor');
const monitor = 'warning' in loaded ? undefined : loaded.settings.monitor;
if (monitor && !monitor.scripts) process.exit(0);

const input = JSON.parse(await text(process.stdin)) as { hook_event_name: string; session_id?: unknown; cwd?: unknown; model?: unknown; effort?: { level?: unknown } };
const { hook_event_name: event, session_id: session, cwd } = input;
// A session without a line, or a failed write, leaves the scan to read the repository from the transcript's folder. The Antigravity
// adapter passes the plugin folder when the agent has no folder: that is not the session's.
const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
const plugin = fileURLToPath(new URL('..', import.meta.url));

// The hash of the session's inventory, kept in the state folder; null where it could not be read, with why on stderr: the kind of error
// alone, as its message may quote a config file.
async function inventoryOf(folder: string): Promise<string | null> {
  try {
    const { inventory, keep } = await import('@cedarloom/monitor/inventory');
    const { AGENTS, DEFAULT_AGENT } = await import('@cedarloom/hosts/registry');
    const { servesHost } = await import('@cedarloom/hosts/agent/installs');
    // A built plugin serves one host; a checkout serves each, and counts as the default one's.
    const served = AGENTS.filter((agent) => servesHost(plugin, agent));
    return keep(inventory(served.length === 1 ? served[0]! : DEFAULT_AGENT, folder, { model: input.model, effort: input.effort?.level, loaded: [plugin] }));
  } catch (error) {
    process.stderr.write(`cedarloom: the session's inventory was not recorded: ${(error as NodeJS.ErrnoException).code ?? (error as Error).name}\n`);
    return null;
  }
}

if (monitor?.scripts && typeof cwd === 'string' && isAbsolute(cwd) && real(cwd) !== real(plugin) && typeof session === 'string' && /^[\w.:@-]{1,100}$/.test(session)) {
  const repo = loaded.config?.usageRepo(cwd) ?? null;
  const dir = stateFolder();
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const inventory = await inventoryOf(cwd), file = join(dir, 'sessions.jsonl');
    // The lock the watcher's daily cleanup rewrites the file under (packages/watcher/src/cleanup.mts retain).
    withLock(`${file}.lock`, () => appendFileSync(file, `${JSON.stringify({ session, repo, at: new Date().toISOString(), inventory })}\n`), 10_000);
  } catch (error) {
    process.stderr.write(`cedarloom: the session's repository was not recorded: ${(error as Error).message}\n`);
  }
}
// A config that cannot load records nothing, as no repository can be named, and emits only the warning and notice.
if ('warning' in loaded) process.stdout.write(JSON.stringify({ systemMessage: loaded.warning, hookSpecificOutput: { hookEventName: event, additionalContext: loaded.notice } }));
