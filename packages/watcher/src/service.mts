// The user service that runs the watcher's supervisor (docs/watcher/index.md#start-and-stop): a launchd agent on macOS, a systemd user unit
// on Linux. It starts the supervisor at login (systemd: at boot, as it runs only with lingering) and again after a crash or a SIGKILL;
// a supervisor that exits with status 0 (after a stop) stays down until the next login. Neither manager kills the
// processes a stopped supervisor leaves: the watcher ends after its poll, and the workers keep running.
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { escaped } from '@cedarloom/shared/child';
import { requireProgram } from '@cedarloom/shared/lock';
import { PROVIDER_ENV } from '@cedarloom/config/policy';

const LABEL = 'cedarloom.watcher', UNIT = 'cedarloom-watcher.service';
// The variables the service gets from the session that ran start: where programs and the tools' files are, each repository and issue
// provider's host, extra and config variables, and the proxy and certificates that reach the network. Tokens stay out of the service file: the watcher
// reads those of the providers by reference (provider-tokens.mts).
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
    throw new Error(`${name} ${args.join(' ')} failed: ${said}`, { cause: e });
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

// Whether the manager gives its services variable by its own settings (launchctl setenv, systemd's environment.d).
export const gives = (kind: 'launchd' | 'systemd', variable: string): boolean => {
  try { return kind === 'launchd' ? call('launchctl', ['getenv', variable]) !== '' : call('systemctl', ['--user', 'show-environment']).split('\n').some((line) => line.startsWith(`${variable}=`)); } catch { return false; }
};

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

// The state folder a service serves, by its working folder; null with the reason where that is not read, which counts as another one's.
type Served = { folder: string } | { folder: null; why: string };
// realpathSync.native: a case-insensitive disk holds one folder under each case of its name.
const real = (path: string) => { try { return realpathSync.native(path); } catch { return path; } };
const mine = (folder: string | null, dir: string) => folder !== null && real(folder) === real(dir);

// The loaded service; null for none. Its manager says what it serves, as another home or state folder has its file elsewhere.
function loaded(kind: 'launchd' | 'systemd'): Served | null {
  let said: string;
  try {
    said = kind === 'launchd' ? call('launchctl', ['print', `${domain()}/${LABEL}`]) : call('systemctl', ['--user', 'show', UNIT, '--property=LoadState', '--property=WorkingDirectory']);
  } catch (e) {
    // 113: launchd has no service of that label. A domain that does not answer, as in an ssh session, has none loaded.
    if (kind === 'launchd' && (((e as Error).cause as { status?: unknown }).status === 113 || !answers('launchctl', ['print', domain()]))) return null;
    return { folder: null, why: (e as Error).message };
  }
  if (kind === 'systemd' && /^LoadState=not-found$/m.test(said)) return null;
  const folder = (kind === 'launchd' ? /^\tworking directory = (.+)$/m : /^WorkingDirectory=(.+)$/m).exec(said)?.[1];
  return folder === undefined ? { folder: null, why: `${kind} names no working folder` } : { folder };
}

// The launchd agent whose file lies in this home, loaded or not; null for none.
function installed(): Served | null {
  try {
    const folder = /<key>WorkingDirectory<\/key>\s*<string>([^<]+)<\/string>/.exec(readFileSync(plistFile(), 'utf8'))?.[1];
    return folder === undefined ? { folder: null, why: `${plistFile()} names no working folder` } : { folder: folder.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') };
  } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : { folder: null, why: (e as Error).message }; }
}

// Why start may not put the state folder dir under the manager: the loaded service, or the agent file start would overwrite, serves
// another one. Null where it may.
export function foreign(kind: 'launchd' | 'systemd', dir: string): string | null {
  const others = (service: Served | null) => (service && !mine(service.folder, dir) ? service : null);
  const running = others(loaded(kind)), service = running ?? (kind === 'launchd' ? others(installed()) : null);
  if (!service) return null;
  const name = kind === 'systemd' ? `systemd user unit ${UNIT}` : running ? `launchd agent ${LABEL}` : `launchd agent file ${escaped(plistFile())}`;
  const said = (serves: string, more = '') => `the ${name} serves ${serves}, not ${escaped(dirname(dir))}, and is left as it is${more}`;
  if (service.folder === null) return said(`a state folder that was not read (${escaped(service.why)})`);
  return said(`the state folder ${escaped(dirname(service.folder))}`, '. To end that one: cedarloom stop, with the environment it was started with');
}

// A word of a shell command, for a command that is printed to be pasted.
export const word = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
// What names the state folder dir and the user config of this process before a printed command: the shell it is pasted in may lack them.
export const environment = (dir: string) => [['CEDARLOOM_STATE_DIR', dirname(dir)], ['XDG_CONFIG_HOME', process.env['XDG_CONFIG_HOME']]].flatMap(([name, value]) => (value ? [`${name}=${word(value)}`] : [])).join(' ');

const present = (file: string) => { try { readFileSync(file); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; } };

// Unloads and removes each service file start wrote for the state folder dir, so nothing starts the supervisor again; a supervisor
// still running gets SIGTERM from its manager and, past the manager's wait, SIGKILL, its watcher left to end after its poll. A service
// of another state folder stays, loaded and on disk. Returns the files removed; a manager's failure throws, and so does a service whose
// folder is not read.
export function unload(dir: string) {
  const removed: string[] = [];
  const plistAt = plistFile(), unitAt = unitFile(dir);
  const unread = (service: Served | null) => { if (service?.folder === null) throw new Error(`the state folder it serves was not read: ${service.why}`); };
  const file = installed();
  if (file) {
    const service = loaded('launchd');
    unread(service ?? file);
    if (service && mine(service.folder, dir)) call('launchctl', ['bootout', `${domain()}/${LABEL}`]);
    if (mine(file.folder ?? service?.folder ?? null, dir)) {
      rmSync(plistAt);
      removed.push(plistAt);
    }
  }
  if (present(unitAt)) {
    const service = loaded('systemd');
    unread(service);
    // The unit file lies in dir, so it goes; the unit of its name may be linked to another folder's.
    const own = !service || mine(service.folder, dir);
    if (own) call('systemctl', ['--user', 'disable', '--now', UNIT]);
    rmSync(unitAt);
    if (own) call('systemctl', ['--user', 'daemon-reload']);
    removed.push(unitAt);
  }
  return removed;
}
