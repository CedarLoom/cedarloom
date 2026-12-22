// SessionStart hook of the monitor: while monitor.scripts is on, appends one line to sessions.jsonl in the state folder with the
// session id and its repository, which the usage scan groups sessions by. The mishap-log prompt line is owned by the cedarloom-skills plugin's kaizen hook.
import { appendFileSync, mkdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { stateFolder } from '@cedarloom/shared/state';

await import('@cedarloom/shared/compile-cache').catch(() => {});
const { hookConfig } = await import('@cedarloom/config/hook-config');
const loaded = await hookConfig('monitor');
const monitor = 'warning' in loaded ? undefined : loaded.settings.monitor;
if (monitor && !monitor.scripts) process.exit(0);

const { hook_event_name: event, session_id: session, cwd } = JSON.parse(await text(process.stdin)) as { hook_event_name: string; session_id?: unknown; cwd?: unknown };
// A session without a line, or a failed write, leaves the scan to read the repository from the transcript's folder. The Antigravity
// adapter passes the plugin folder when the agent has no folder: that is not the session's.
const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
const agentFolder = typeof cwd === 'string' && isAbsolute(cwd) && real(cwd) !== real(fileURLToPath(new URL('..', import.meta.url)));
const repo = monitor?.scripts && agentFolder && typeof session === 'string' && /^[\w.:@-]{1,100}$/.test(session) ? loaded.config?.usageRepo(cwd) : undefined;
if (repo) {
  const dir = stateFolder();
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(join(dir, 'sessions.jsonl'), `${JSON.stringify({ session, repo, at: new Date().toISOString() })}\n`);
  } catch (error) {
    process.stderr.write(`cedarloom: the session's repository was not recorded: ${(error as Error).message}\n`);
  }
}
// A config that cannot load records nothing, as no repository can be named, and emits only the warning and notice.
if ('warning' in loaded) process.stdout.write(JSON.stringify({ systemMessage: loaded.warning, hookSpecificOutput: { hookEventName: event, additionalContext: loaded.notice } }));
