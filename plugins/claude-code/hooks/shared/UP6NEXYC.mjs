// node_modules/@cedarloom/shared/src/child.mjs
import { execFileSync } from "node:child_process";
var CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
var escaped = (text, to = "?") => typeof to === "string" ? text.replace(CONTROL, to) : text.replace(CONTROL, to);
var printableJson = (value, space) => JSON.stringify(value, null, space).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));
var REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
var CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
var REPOSITORY_VARS = { gh: "GH_REPO", glab: "GITLAB_REPO" };
var ELSEWHERE = new Set(Object.values(REPOSITORY_VARS));
var childEnv = () => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !ELSEWHERE.has(k) && !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))),
    GIT_TERMINAL_PROMPT: "0",
    // A worker shares the git directory: a replace ref it wrote must not swap one object for another.
    GIT_NO_REPLACE_OBJECTS: "1",
    // Nor a promisor remote it configured run its transport command to fetch a missing object. A git that ignores this variable (unpatched releases below 2.45) still fetches lazily; hookFreeGit refuses any promisor (partialClone).
    GIT_NO_LAZY_FETCH: "1"
  };
};
var watcherEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !ELSEWHERE.has(k) && !REPO_VARS.test(k))), GIT_TERMINAL_PROMPT: "0" });
var IN_GROUP = `const [file, ...args] = process.argv.slice(1);
let c;
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { try { process.kill(-c.pid, 'SIGKILL'); } catch {} process.exit(1); });
c = require('node:child_process').spawn(file, args, { stdio: 'inherit', detached: true, windowsHide: true });
c.on('error', (e) => { console.error(e.message); process.exit(1); });
c.on('exit', (code) => process.exit(code ?? 1));`;
function sh(cwd, cmd, args, timeout = 12e4, env = {}, encoding = "utf8", input, group = false) {
  const run = () => execFileSync(group ? process.execPath : cmd, group ? ["-e", IN_GROUP, "--", cmd, ...args] : args, { cwd, env: { ...childEnv(), ...env }, encoding, ...input === void 0 ? { stdio: ["ignore", "pipe", "pipe"] } : { input: Buffer.from(input), stdio: ["pipe", "pipe", "pipe"] }, maxBuffer: encoding === "buffer" ? 128 << 20 : 64 << 20, timeout, killSignal: group ? "SIGTERM" : "SIGKILL" });
  if (!group) return run();
  try {
    return run();
  } catch (e) {
    const { code, stderr } = e;
    e.message = code === "ETIMEDOUT" ? `${cmd} ended at its time limit of ${timeout / 1e3} s` : `Command failed: ${[cmd, ...args].join(" ")}
${String(stderr ?? "")}`;
    throw e;
  }
}
var settings = (output) => output.split("\0").flatMap((entry, i, all) => i % 2 ? [[all[i - 1] ?? "", ...entry.split(/\n(.*)/s)]] : []);
var OWN = ["local", "worktree"];
var redacted = (key) => escaped(key.replace(/^([^.]+)\..+\.([^.]+)$/s, "$1.*.$2"));
var PROMISOR = /^(?:remote\.(.+)\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
var partialClone = (found) => found.some(([, key]) => PROMISOR.test(key));

// node_modules/@cedarloom/shared/src/git.mjs
import { accessSync, closeSync, constants, openSync, statSync } from "node:fs";
import { devNull } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
var program = (name, path = process.env["PATH"]) => (path ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, process.platform === "win32" ? `${name}.exe` : name)).find((file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
});
var executable = (name) => (process.env["PATH"] ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, process.platform === "win32" ? `${name}.exe` : name)).find((path) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
});
var gitProgram = () => program("git");
var hasTerminal = () => {
  try {
    closeSync(openSync("/dev/tty", "r"));
    return true;
  } catch {
    return false;
  }
};
var RUNS = /^(?:filter\..*|lfs\.(?:extension|customtransfer)\..*|merge\..*\.driver|diff\.external|diff\..*\.(?:textconv|command)|gpg(?:\..*)?\.program|gpg\.ssh\.defaultkeycommand|url\..*\.(?:insteadof|pushinsteadof)|remote\..*\.(?:uploadpack|receivepack|proxy|vcs)|protocol\.(?:.*\.)?allow|http\.(?:.*\.)?(?:proxy|sslverify|sslcainfo|sslcapath|curloptresolve)|(?:fetch|transfer)\.bundleuri|core\.(?:sshcommand|alternaterefscommand|gitproxy|askpass|pager|editor)|sequence\.editor|credential\..*|include(?:if)?\..*)$/is;
function hookFreeGit(project, program2 = gitProgram(), timeout, env = {}) {
  const git = guardedGit(project, program2, timeout, env);
  return (...args) => git("utf8", args, void 0);
}
function guardedGit(project, program2, timeout, env) {
  if (!program2) throw new Error("git is in no absolute folder of PATH");
  const raw = (encoding, args, input, group = false) => sh(project, program2, ["--no-replace-objects", "--no-optional-locks", "-C", project, "-c", `core.hooksPath=${devNull}`, "-c", "core.fsmonitor=false", "-c", "core.commitGraph=false", "-c", "protocol.ext.allow=never", "-c", "submodule.recurse=false", ...args], timeout, { ...env, LC_ALL: "C" }, encoding, input, group);
  const run = (...args) => raw("utf8", args);
  return (encoding, args, input) => {
    let at = 0;
    while (args[at] === "-c") at += 2;
    const command = args[at] ?? "";
    const listed = settings(run("config", "--show-scope", "-z", "--list"));
    if (partialClone(listed)) throw new Error("git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command");
    const runs = [...new Set(listed.filter(([scope, key]) => OWN.includes(scope) && RUNS.test(key)).map(([, key]) => redacted(key)))];
    if (runs.length) throw new Error(`the git config of ${project} sets ${runs.join(", ")}, which can make git run a command or fetch from elsewhere; remove it to go on`);
    const hooks = [...new Set(listed.map(([, key]) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== void 0))];
    if (hooks.some((name) => name.includes("="))) throw new Error("git config defines a hook whose name holds =, which -c cannot turn off");
    if (command === "status" && run("ls-files", "--stage", "-z").split("\0").some((entry) => entry.startsWith("160000 "))) throw new Error(`${project} holds a submodule, whose own git config git status would use`);
    const call = command === "fetch" ? [...args.slice(0, at + 1), "--no-recurse-submodules", ...args.slice(at + 1)] : args;
    const remote = ["fetch", "ls-remote", "push"].includes(command) && process.platform !== "win32" && !hasTerminal();
    return raw(encoding, [...hooks.flatMap((name) => ["-c", `hook.${name}.enabled=false`]), ...call], input, remote);
  };
}

export {
  escaped,
  printableJson,
  REPO_VARS,
  REPOSITORY_VARS,
  watcherEnv,
  program,
  executable,
  gitProgram,
  hookFreeGit
};
