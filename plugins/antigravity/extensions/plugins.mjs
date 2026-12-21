import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { program } from "../core/git.mjs";
import { stateFolder } from "../core/state.mjs";
import { escaped } from "../core/policy.mjs";
import { FULL_SHA, ID, inFolder, isObject, manifestErrors, parseUrl } from "./manifest.mjs";
import { gitStderr, readRegularJsonFile, verifyApprovedFolder, verifyStoreDir } from "./verify.mjs";
const own = (o, key) => Object.hasOwn(o, key) ? o[key] : void 0;
function verifyPluginDir(id, realFolder, approvedCommit, localGit, relPath) {
  if (!inFolder(relPath)) throw new Error(`${id}: invalid agentPlugin path ${escaped(relPath)}`);
  const parts = relPath.split("/");
  let cur = realFolder;
  for (const part of parts) {
    cur = join(cur, part);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      throw new Error(`${id}: agentPlugin path ${escaped(relPath)} does not exist`);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`${id}: agentPlugin path ${escaped(relPath)} must be a real directory with no symbolic links`);
    }
  }
  const realPlugin = realpathSync(resolve(realFolder, relPath));
  if (!realPlugin.startsWith(`${realFolder}${sep}`)) {
    throw new Error(`${id}: agentPlugin path ${escaped(relPath)} resolves outside the extension folder`);
  }
  let treeOut;
  try {
    treeOut = localGit("ls-tree", "-r", "-z", approvedCommit, "--", relPath);
  } catch (e) {
    throw new Error(`${id}: cannot inspect agentPlugin ${escaped(relPath)} in approved commit: ${gitStderr(e)}`);
  }
  const prefix = `${relPath}/`;
  let regularCount = 0;
  for (const entry of treeOut.split("\0")) {
    if (!entry) continue;
    const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]+)$/.exec(entry);
    if (!match || !match[3].startsWith(prefix)) {
      throw new Error(`${id}: agentPlugin ${escaped(relPath)} contains a symbolic link, gitlink or non-regular entry in approved commit ${approvedCommit}`);
    }
    regularCount += 1;
  }
  if (regularCount === 0) {
    throw new Error(`${id}: agentPlugin ${escaped(relPath)} has no tracked files in approved commit ${approvedCommit}`);
  }
  return realPlugin;
}
function approvedAgentPlugins(env = process.env) {
  const store = join(stateFolder(env), "extensions");
  const realStore = verifyStoreDir(store);
  if (!realStore) return [];
  const parsedRecords = readRegularJsonFile(join(store, "extensions.json"), "extensions.json");
  if (parsedRecords === void 0) return [];
  if (!isObject(parsedRecords)) throw new Error("extensions.json: must be a JSON object");
  const storeEntries = readdirSync(store);
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  let git;
  for (const id of Object.keys(parsedRecords).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
    if (!ID.test(id)) throw new Error(`extensions.json: invalid extension id ${escaped(id)}`);
    const record = parsedRecords[id];
    if (!isObject(record)) throw new Error(`extensions.json: invalid record for ${id}`);
    const approved = own(record, "approved");
    const commit = own(record, "commit");
    const approvedCommit = own(record, "approvedCommit");
    if (approved !== true || typeof commit !== "string" || !FULL_SHA.test(commit) || typeof approvedCommit !== "string" || !FULL_SHA.test(approvedCommit) || approvedCommit !== commit) {
      continue;
    }
    const manifest = own(record, "manifest");
    const rawPlugins = isObject(manifest) ? own(manifest, "agentPlugins") : void 0;
    if (rawPlugins === void 0) continue;
    const source = own(record, "source");
    if (typeof source !== "string" || parseUrl(source) === null || !isObject(manifest) || manifestErrors(manifest).length > 0 || own(manifest, "id") !== id) {
      throw new Error(`extensions.json: invalid approved record for ${id}`);
    }
    if (!Array.isArray(rawPlugins) || rawPlugins.length === 0) continue;
    if (!git) {
      git = program("git", env["PATH"]);
      if (!git) throw new Error("git is in no absolute folder of PATH");
    }
    const verified = verifyApprovedFolder(store, realStore, storeEntries, id, approvedCommit, manifest, git);
    for (const entry of rawPlugins) {
      if (!isObject(entry) || typeof own(entry, "path") !== "string") {
        throw new Error(`${id}: invalid agentPlugins entry`);
      }
      const dir = verifyPluginDir(id, verified.realFolder, verified.commit, verified.localGit, own(entry, "path"));
      if (!seen.has(dir)) {
        seen.add(dir);
        out.push(dir);
      }
    }
  }
  return out;
}
export {
  approvedAgentPlugins
};
