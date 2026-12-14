// The user service that runs the watcher's supervisor (docs/watcher.md#start-and-stop): a launchd agent on macOS, a systemd user unit
// on Linux. It starts the supervisor at login (with lingering, at boot) and again after a crash or a SIGKILL; a supervisor that exits
// with status 0 (after a stop, or when it gave up) stays down. Neither manager kills the processes a stopped supervisor leaves: the
// watcher ends after its poll, and the workers keep running.
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { program } from '../adapter/plain.mts';

const LABEL = 'cedarloom.watcher', UNIT = 'cedarloom-watcher.service';
// The variables the service gets from the session that ran start: where programs and the tools' files are. Tokens and other
// secrets stay out of the service file.
const CARRIED = ['PATH', 'LANG', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_TMPDIR', 'CODEX_HOME', 'GH_HOST', 'GH_CONFIG_DIR', 'ORCA_CLI_COMMAND'];
const OPTIONS: ExecFileSyncOptionsWithStringEncoding = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true };

const plistFile = () => join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
// Where the systemd user manager reads units: $XDG_CONFIG_HOME/systemd/user, ~/.config when the variable is unset or not absolute.
const unitFile = () => { const set = process.env['XDG_CONFIG_HOME']; return join(set && isAbsolute(set) ? set : join(homedir(), '.config'), 'systemd', 'user', UNIT); };
const domain = () => `gui/${process.getuid?.()}`;

// Runs a service manager command; a failure throws with its first error line.
function call(name: string, args: string[]) {
  try { execFileSync(program(name), args, OPTIONS); } catch (e) {
    const said = String((e as { stderr?: string }).stderr ?? '').trim().split('\n')[0] || (e as Error).message;
    throw new Error(`${name} ${args.join(' ')} failed: ${said}`);
  }
}
// Whether a command runs and exits 0: false for a program not on PATH too.
const answers = (name: string, args: string[]) => { try { call(name, args); return true; } catch { return false; } };

// The manager that can run the supervisor: launchd's domain of the logged-in user, else a systemd user manager; null for neither
// (Windows, a container, an ssh session on a Mac).
export const manager = (): 'launchd' | 'systemd' | null =>
  (answers('launchctl', ['print', domain()]) ? 'launchd' : answers('systemctl', ['--user', 'show-environment']) ? 'systemd' : null);

const carried = () => CARRIED.flatMap((name) => { const value = process.env[name]; return value ? [[name, value] as const] : []; });
const plain = (value: string) => { if (/[\0-\x1f\x7f]/.test(value)) throw new Error(`a service file takes no control character: ${JSON.stringify(value)}`); return value; };
const xml = (value: string) => plain(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// systemd expands % specifiers in every value below and $ variables in ExecStart; a quoted word takes \ escapes.
const percent = (value: string) => plain(value).replace(/%/g, '%%');
const quoted = (value: string) => `"${percent(value).replace(/[\\"]/g, '\\$&')}"`;

const plist = (argv: string[], dir: string, log: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- cedarloom start writes this file and cedarloom stop removes it. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${argv.map((a) => `    <string>${xml(a)}</string>\n`).join('')}  </array>
  <key>WorkingDirectory</key>
  <string>${xml(dir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${carried().map(([k, v]) => `    <key>${k}</key>\n    <string>${xml(v)}</string>\n`).join('')}  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>AbandonProcessGroup</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(log)}</string>
</dict>
</plist>
`;

const unit = (argv: string[], dir: string, log: string) => `# cedarloom start writes this file and cedarloom stop removes it.
[Unit]
Description=CedarLoom watcher supervisor

[Service]
ExecStart=${argv.map((a) => quoted(a).replace(/\$/g, '$$$$')).join(' ')}
WorkingDirectory=${percent(dir)}
${carried().map(([k, v]) => `Environment=${quoted(`${k}=${v}`)}\n`).join('')}StandardOutput=append:${percent(log)}
StandardError=append:${percent(log)}
Restart=on-failure
KillMode=process

[Install]
WantedBy=default.target
`;

const write = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };

// Writes the service file for argv, run in dir with its output appended to log, and loads it, which starts the supervisor; returns the
// file and, for systemd, what starts it at boot before a login.
export function load(kind: 'launchd' | 'systemd', argv: string[], dir: string, log: string) {
  if (kind === 'launchd') {
    const file = plistFile();
    write(file, plist(argv, dir, log));
    // A supervisor that gave up leaves its agent loaded, and launchd loads no label twice.
    const target = `${domain()}/${LABEL}`;
    if (answers('launchctl', ['print', target])) call('launchctl', ['bootout', target]);
    call('launchctl', ['bootstrap', domain(), file]);
    return { service: file };
  }
  const file = unitFile();
  write(file, unit(argv, dir, log));
  for (const args of [['daemon-reload'], ['enable', UNIT], ['restart', UNIT]]) call('systemctl', ['--user', ...args]);
  return { service: file, note: 'the service starts at your login; to start it at boot before a login: loginctl enable-linger' };
}

const present = (file: string) => { try { readFileSync(file); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; } };

// Unloads and removes each service file start wrote, so nothing starts the supervisor again; a supervisor still running gets SIGTERM
// from its manager and, past the manager's wait, SIGKILL, its watcher left to end after its poll. Returns the files removed.
export function unload() {
  const removed: string[] = [];
  const plistAt = plistFile(), unitAt = unitFile();
  if (present(plistAt)) {
    const target = `${domain()}/${LABEL}`;
    if (answers('launchctl', ['print', target])) call('launchctl', ['bootout', target]);
    rmSync(plistAt);
    removed.push(plistAt);
  }
  if (present(unitAt)) {
    call('systemctl', ['--user', 'disable', '--now', UNIT]);
    rmSync(unitAt);
    call('systemctl', ['--user', 'daemon-reload']);
    removed.push(unitAt);
  }
  return removed;
}
