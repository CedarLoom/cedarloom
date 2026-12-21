import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { requireProgram } from "../core/lock.mjs";
import { PROVIDER_ENV } from "../core/policy.mjs";
const LABEL = "cedarloom.watcher", UNIT = "cedarloom-watcher.service";
const CARRIED = [
  "PATH",
  "LANG",
  "XDG_CONFIG_HOME",
  "XDG_STATE_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_TMPDIR",
  "CODEX_HOME",
  "ORCA_CLI_COMMAND",
  ...new Set(Object.values(PROVIDER_ENV).flatMap((env) => [env.host, ...env.extra ?? [], ...env.config])),
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "ALL_PROXY",
  "all_proxy",
  "NO_PROXY",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR"
];
const OPTIONS = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 12e4, killSignal: "SIGKILL", windowsHide: true };
const plistFile = () => join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const unitFile = (dir) => join(dir, UNIT);
const domain = () => `gui/${process.getuid?.()}`;
function call(name, args) {
  try {
    return execFileSync(requireProgram(name), args, OPTIONS).trim();
  } catch (e) {
    const said = String(e.stderr ?? "").trim().split("\n")[0] || e.message;
    throw new Error(`${name} ${args.join(" ")} failed: ${said}`);
  }
}
const answers = (name, args) => {
  try {
    call(name, args);
    return true;
  } catch {
    return false;
  }
};
function manager() {
  if (answers("launchctl", ["print", domain()])) return { kind: "launchd" };
  const down = "a reboot or a killed supervisor leaves the watcher down until cedarloom start";
  if (!answers("systemctl", ["--user", "show-environment"])) return { kind: null, note: `no user service manager answered (launchctl, systemctl --user): ${down}` };
  let linger = "";
  try {
    linger = call("loginctl", ["show-user", String(process.getuid?.()), "--property=Linger", "--value"]);
  } catch {
  }
  if (linger === "yes") return { kind: "systemd" };
  return { kind: null, note: `systemd runs your user manager only while you are logged in, and would end the watcher at your last logout: ${down}. To run it under systemd: loginctl enable-linger, and the next cedarloom start does` };
}
const carried = () => CARRIED.flatMap((name) => {
  const value = process.env[name];
  return value ? [[name, value]] : [];
});
const plain = (value) => {
  if (/[\0-\x1f\x7f]/.test(value)) throw new Error(`a service file takes no control character: ${JSON.stringify(value)}`);
  return value;
};
const xml = (value) => plain(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const percent = (value) => plain(value).replace(/%/g, "%%");
const quoted = (value) => `"${percent(value).replace(/[\\"]/g, "\\$&")}"`;
const plist = (argv, dir, log) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- cedarloom start writes this file and cedarloom stop removes it. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${argv.map((a) => `    <string>${xml(a)}</string>
`).join("")}  </array>
  <key>WorkingDirectory</key>
  <string>${xml(dir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>CEDARLOOM_SERVICE</key>
    <string>launchd</string>
${carried().map(([k, v]) => `    <key>${k}</key>
    <string>${xml(v)}</string>
`).join("")}  </dict>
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
const unit = (argv, dir, log) => `# cedarloom start writes this file and cedarloom stop removes it.
[Unit]
Description=CedarLoom watcher supervisor

[Service]
ExecStart=${argv.map((a) => quoted(a).replace(/\$/g, "$$$$")).join(" ")}
WorkingDirectory=${percent(dir)}
Environment="CEDARLOOM_SERVICE=systemd"
${carried().map(([k, v]) => `Environment=${quoted(`${k}=${v}`)}
`).join("")}StandardOutput=append:${percent(log)}
StandardError=append:${percent(log)}
Restart=on-failure
KillMode=process

[Install]
WantedBy=default.target
`;
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, { mode: 384 });
  chmodSync(file, 384);
};
function load(kind, argv, dir, log) {
  if (kind === "launchd") {
    const file2 = plistFile();
    write(file2, plist(argv, dir, log));
    const target = `${domain()}/${LABEL}`;
    if (answers("launchctl", ["print", target])) call("launchctl", ["bootout", target]);
    call("launchctl", ["bootstrap", domain(), file2]);
    return { service: file2 };
  }
  const file = unitFile(dir);
  write(file, unit(argv, dir, log));
  for (const args of [["enable", file], ["daemon-reload"], ["restart", UNIT]]) call("systemctl", ["--user", ...args]);
  return { service: file };
}
const present = (file) => {
  try {
    readFileSync(file);
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
};
function unload(dir) {
  const removed = [];
  const plistAt = plistFile(), unitAt = unitFile(dir);
  if (present(plistAt)) {
    const target = `${domain()}/${LABEL}`;
    if (answers("launchctl", ["print", target])) call("launchctl", ["bootout", target]);
    rmSync(plistAt);
    removed.push(plistAt);
  }
  if (present(unitAt)) {
    call("systemctl", ["--user", "disable", "--now", UNIT]);
    rmSync(unitAt);
    call("systemctl", ["--user", "daemon-reload"]);
    removed.push(unitAt);
  }
  return removed;
}
export {
  load,
  manager,
  unload
};
