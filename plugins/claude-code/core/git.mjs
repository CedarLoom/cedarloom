import { accessSync, constants, statSync } from "node:fs";
import { devNull } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { OWN, partialClone, redacted, settings, sh } from "./policy.mjs";
const program = (name, path = process.env["PATH"]) => (path ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, process.platform === "win32" ? `${name}.exe` : name)).find((file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
});
const executable = (name) => (process.env["PATH"] ?? "").split(delimiter).filter((folder) => isAbsolute(folder)).map((folder) => join(folder, process.platform === "win32" ? `${name}.exe` : name)).find((path) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
});
const gitProgram = () => program("git");
const branchDiffs = (base) => [[base, "HEAD"], ["--cached", base], [base]];
const RUNS = /^(?:filter\..*|merge\..*\.driver|diff\.external|diff\..*\.(?:textconv|command)|gpg(?:\..*)?\.program|gpg\.ssh\.defaultkeycommand|url\..*\.(?:insteadof|pushinsteadof)|remote\..*\.(?:uploadpack|receivepack|proxy|vcs)|protocol\.(?:.*\.)?allow|http\.(?:.*\.)?(?:proxy|sslverify|sslcainfo|sslcapath|curloptresolve)|(?:fetch|transfer)\.bundleuri|core\.(?:sshcommand|alternaterefscommand|gitproxy|askpass|pager|editor)|sequence\.editor|credential\..*|include(?:if)?\..*)$/is;
function hookFreeGit(project, program2 = gitProgram(), timeout, env = {}) {
  const git = guardedGit(project, program2, timeout, env);
  return (...args) => git("utf8", args, void 0);
}
function gitSigns(git) {
  try {
    return git("config", "--type=bool", "--get", "commit.gpgsign").trim() === "true";
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}
function hookFreeGitBatch(project, program2 = gitProgram(), timeout, env = {}) {
  const git = guardedGit(project, program2, timeout, env);
  return (args, input) => git("buffer", args, input);
}
function guardedGit(project, program2, timeout, env) {
  if (!program2) throw new Error("git is in no absolute folder of PATH");
  const raw = (encoding, args, input) => sh(project, program2, ["--no-replace-objects", "--no-optional-locks", "-C", project, "-c", `core.hooksPath=${devNull}`, "-c", "core.fsmonitor=false", "-c", "core.commitGraph=false", "-c", "protocol.ext.allow=never", "-c", "submodule.recurse=false", ...args], timeout, { ...env, LC_ALL: "C" }, encoding, input);
  const run = (...args) => raw("utf8", args);
  return (encoding, args, input) => {
    const listed = settings(run("config", "--show-scope", "-z", "--list"));
    if (partialClone(listed)) throw new Error("git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command");
    const runs = [...new Set(listed.filter(([scope, key]) => OWN.includes(scope) && RUNS.test(key)).map(([, key]) => redacted(key)))];
    if (runs.length) throw new Error(`the git config of ${project} sets ${runs.join(", ")}, which can make git run a command or fetch from elsewhere; remove it to go on`);
    const hooks = [...new Set(listed.map(([, key]) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== void 0))];
    if (hooks.some((name) => name.includes("="))) throw new Error("git config defines a hook whose name holds =, which -c cannot turn off");
    if (args[0] === "status" && run("ls-files", "--stage", "-z").split("\0").some((entry) => entry.startsWith("160000 "))) throw new Error(`${project} holds a submodule, whose own git config git status would use`);
    const call = args[0] === "fetch" ? ["fetch", "--no-recurse-submodules", ...args.slice(1)] : args;
    return raw(encoding, [...hooks.flatMap((name) => ["-c", `hook.${name}.enabled=false`]), ...call], input);
  };
}
export {
  branchDiffs,
  executable,
  gitProgram,
  gitSigns,
  hookFreeGit,
  hookFreeGitBatch,
  program
};
