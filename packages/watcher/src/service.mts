// The user service that runs the watcher's supervisor (docs/watcher/index.md#start-and-stop): a launchd agent on macOS, a systemd user unit
// on Linux. It starts the supervisor at login (systemd: at boot, as it runs only with lingering) and again after a crash or a SIGKILL;
// a supervisor that exits with status 0 (after a stop) stays down until the next login. Neither manager kills the
// processes a stopped supervisor leaves: the watcher ends after its poll, and the workers keep running.
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { requireProgram } from '@cedarloom/shared/lock';
import { PROVIDER_ENV } from '@cedarloom/config/policy';

const LABEL = 'cedarloom.watcher', UNIT = 'cedarloom-watcher.service';
// The variables the service gets from the session that ran start: where programs and the tools' files are, each repository and issue
// provider's host, extra and config variables, and the proxy and certificates that reach the network. Tokens stay out of the service file.
const CARRIED = ['PATH', 'LANG', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'CEDARLOOM_STATE_DIR', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_TMPDIR', 'CODEX_HOME', 'COPILOT_HOME', 'ORCA_CLI_COMMAND',
  ...new Set(Object.values(PROVIDER_ENV).flatMap((env) => [env.host, ...(env.extra ?? []), ...env.config])),
  'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];
const OPTIONS: ExecFileSyncOptionsWithStringEncoding = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true };

const plistFile = () => join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
// In the watcher's state folder, which systemctl enable links into the user manager's own unit folder.
const unitFile = (dir: string) => join(dir, UNIT);
const domain = () => `gui/${process.getuid?.()}`;

// Runs a service manager command and returns its output; a failure throws with its first error line.
function call(name: string, args: string[]) {
  try { return execFileSync(requireProgram(name), args, OPTIONS).trim(); } catch (e) {
    const said = String((e as { stderr?: string }).stderr ?? '').trim().split('\n')[0] || (e as Error).message;
    throw new Error(`${name} ${args.join(' ')} failed: ${said}`);
  }
}
// Whether a command runs and exits 0: false for a program not on PATH too.
const answers = (name: string, args: string[]) => { try { call(name, args); return true; } catch { return false; } };

// The manager that can run the supervisor: launchd's domain of the logged-in user, else a systemd user manager of a user with
// lingering; for neither, why start runs the supervisor in the background (Windows, a container, an ssh session on a Mac).
export function manager(): { kind: 'launchd' | 'systemd' } | { kind: null; note: string } {
  if (answers('launchctl', ['print', domain()])) return { kind: 'launchd' };
  const down = 'a reboot or a killed supervisor leaves the watcher down until cedarloom start';
  if (!answers('systemctl', ['--user', 'show-environment'])) return { kind: null, note: `no user service manager answered (launchctl, systemctl --user): ${down}` };
  // Without lingering the user manager ends at the last logout, and the watcher and its workers with it.
  let linger = '';
  try { linger = call('loginctl', ['show-user', String(process.getuid?.()), '--property=Linger', '--value']); } catch { /* no loginctl: no lingering */ }
  if (linger === 'yes') return { kind: 'systemd' };
  return { kind: null, note: `systemd runs your user manager only while you are logged in, and would end the watcher at your last logout: ${down}. To run it under systemd: loginctl enable-linger, and the next cedarloom start does` };
}

const carried = () => CARRIED.flatMap((name) => { const value = process.env[name]; return value ? [[name, value] as const] : []; });
const plain = (value: string) => { if (/[\0-\x1f\x7f]/.test(value)) throw new Error(`a service file takes no control character: ${JSON.stringify(value)}`); return value; };
const xml = (value: string) => plain(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// systemd expands % specifiers in every value below and $ variables in ExecStart; a quoted word takes \ escapes.
const percent = (value: string) => plain(value).replace(/%/g, '%%');
const quoted = (value: string) => `"${percent(value).replace(/[\\"]/g, '\\$&')}"`;

// The working folder in each service file, which names the state folder it serves (serves).
const plistFolder = (dir: string) => `<key>WorkingDirectory</key>\n  <string>${xml(dir)}</string>`;
const unitFolder = (dir: string) => `\nWorkingDirectory=${percent(dir)}\n`;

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
  ${plistFolder(dir)}
  <key>EnvironmentVariables</key>
  <dict>
    <key>CEDARLOOM_SERVICE</key>
    <string>launchd</string>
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
ExecStart=${argv.map((a) => quoted(a).replace(/\$/g, '$$$$')).join(' ')}${unitFolder(dir)}Environment="CEDARLOOM_SERVICE=systemd"
${carried().map(([k, v]) => `Environment=${quoted(`${k}=${v}`)}\n`).join('')}StandardOutput=append:${percent(log)}
StandardError=append:${percent(log)}
Restart=on-failure
KillMode=process

[Install]
WantedBy=default.target
`;

// The owner's only: a proxy variable can hold a password.
const write = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text, { mode: 0o600 }); chmodSync(file, 0o600); };

// Writes the service file for argv, run in dir with its output appended to log, and loads it, which starts the supervisor; returns the
// file.
export function load(kind: 'launchd' | 'systemd', argv: string[], dir: string, log: string) {
  if (kind === 'launchd') {
    const file = plistFile();
    write(file, plist(argv, dir, log));
    // A supervisor that ended without a bootout leaves its agent loaded, and launchd loads no label twice.
    const target = `${domain()}/${LABEL}`;
    if (answers('launchctl', ['print', target])) call('launchctl', ['bootout', target]);
    call('launchctl', ['bootstrap', domain(), file]);
    return { service: file };
  }
  const file = unitFile(dir);
  write(file, unit(argv, dir, log));
  for (const args of [['enable', file], ['daemon-reload'], ['restart', UNIT]]) call('systemctl', ['--user', ...args]);
  return { service: file };
}

// Whether the service file start wrote runs the watcher of the state folder dir; one that cannot be read does not. CEDARLOOM_SERVICE
// does not tell: every process a watcher starts inherits it, a watcher on another state folder too.
export function serves(dir: string) {
  const names = (file: string, folder: (dir: string) => string) => { try { return readFileSync(file, 'utf8').includes(folder(dir)); } catch { return false; } };
  return names(plistFile(), plistFolder) || names(unitFile(dir), unitFolder);
}

const present = (file: string) => { try { readFileSync(file); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; } };

// Unloads and removes each service file start wrote for the state folder dir, so nothing starts the supervisor again; a supervisor
// still running gets SIGTERM from its manager and, past the manager's wait, SIGKILL, its watcher left to end after its poll. Returns
// the files removed; a manager's failure throws.
export function unload(dir: string) {
  const removed: string[] = [];
  const plistAt = plistFile(), unitAt = unitFile(dir);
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
