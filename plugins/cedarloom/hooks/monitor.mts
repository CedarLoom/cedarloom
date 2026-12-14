// SessionStart hook of the monitor: while monitor.mishaps is on, one line that tells the session when to record a mishap and the
// command (subagents report to their session); while monitor.scripts is on, one line in sessions.jsonl of the state folder with the
// session id and its repository, which the usage scan groups sessions by.
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hookConfig } from './hook-config.mts';

const loaded = await hookConfig('monitor');
const monitor = 'warning' in loaded ? undefined : loaded.settings.monitor;
if (monitor && !monitor.scripts && !monitor.mishaps) process.exit(0);

const command = `node ${JSON.stringify(fileURLToPath(new URL('../mishap.mts', import.meta.url)))}`;
const line = `Mishap log (CedarLoom): record a failure, a correction from the user, a rule or guard that blocked legitimate work, or waste over about 10 extra tool calls, 15 minutes or 50k tokens, with \`${command} add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text>\`. The same script's \`list\` shows the known causes to reuse, \`--help\` the rules.`;

const { hook_event_name: event, session_id: session, cwd } = JSON.parse(readFileSync(0, 'utf8')) as { hook_event_name: string; session_id?: unknown; cwd?: unknown };
// A session without a line, or a failed write, leaves the scan to read the repository from the transcript's folder. The Antigravity
// adapter passes the plugin folder when the agent has no folder: that is not the session's.
const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
const agentFolder = typeof cwd === 'string' && isAbsolute(cwd) && real(cwd) !== real(fileURLToPath(new URL('..', import.meta.url)));
const repo = monitor?.scripts && agentFolder && typeof session === 'string' && /^[\w.:@-]{1,100}$/.test(session) ? loaded.config?.usageRepo(cwd) : undefined;
if (repo) {
  const state = process.env['XDG_STATE_HOME'];
  const dir = join(state && isAbsolute(state) ? state : join(homedir(), '.local', 'state'), 'cedarloom');
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(join(dir, 'sessions.jsonl'), `${JSON.stringify({ session, repo, at: new Date().toISOString() })}\n`);
  } catch (error) {
    process.stderr.write(`cedarloom: the session's repository was not recorded: ${(error as Error).message}\n`);
  }
}
// A config that cannot load records nothing, as no repository can be named, and adds no mishap line, only the warning and notice.
if ('warning' in loaded) process.stdout.write(JSON.stringify({ systemMessage: loaded.warning, hookSpecificOutput: { hookEventName: event, additionalContext: loaded.notice } }));
else if (monitor?.mishaps) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: line } }));
