import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { devNull } from "node:os";
import { join } from "node:path";
import { hookFreeGit } from "../core/git.mjs";
import { stateFolder } from "../core/state.mjs";
import { escaped } from "../core/policy.mjs";
const MAX_JSON_FILE_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 3e4;
const MANIFEST_FILE = "cedarloom-extension.json";
function gitStderr(error) {
  const err = error;
  const text = Buffer.isBuffer(err.stderr) ? err.stderr.toString("utf8") : typeof err.stderr === "string" && err.stderr.trim() ? err.stderr : String(err.message ?? error);
  return escaped(text.trim());
}
const storeLock = (realStore) => join(realStore, "extensions.lock");
function readRegularJsonFile(filePath, label, maxBytes = MAX_JSON_FILE_BYTES) {
  let fd;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    const code = e.code;
    if (code === "ENOENT") return void 0;
    if (code === "ELOOP") throw new Error(`${label}: must be a regular file, not a symbolic link`);
    throw new Error(`${label}: cannot open: ${escaped(e.message)}`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${label}: must be a regular file`);
    if (st.size > maxBytes) throw new Error(`${label}: larger than ${maxBytes} bytes`);
    const raw = readFileSync(fd, "utf8");
    try {
      return JSON.parse(raw);
    } catch (e) {
      throw new Error(`${label}: invalid JSON: ${escaped(e.message)}`);
    }
  } finally {
    closeSync(fd);
  }
}
function verifyStoreDir(store) {
  let st;
  try {
    st = lstatSync(store);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new Error(`extensions store cannot be read: ${escaped(e.message)}`);
  }
  if (!st.isDirectory()) throw new Error("extensions store must be a directory, not a symbolic link");
  return realpathSync(store);
}
function verifyApprovedFolder(store, realStore, storeEntries, id, approvedCommit, manifest, git) {
  if (!storeEntries.includes(id)) throw new Error(`${id}: extension folder is missing from the store`);
  const folder = join(store, id);
  let folderStat;
  try {
    folderStat = lstatSync(folder);
  } catch (e) {
    throw new Error(`${id}: extension folder cannot be read: ${escaped(e.message)}`);
  }
  if (!folderStat.isDirectory()) throw new Error(`${id}: extension store entry must be a directory, not a symbolic link`);
  const realFolder = realpathSync(folder);
  if (realFolder !== join(realStore, id)) throw new Error(`${id}: extension folder resolves outside the store`);
  const gitDir = join(realFolder, ".git");
  let gitDirStat;
  try {
    gitDirStat = lstatSync(gitDir);
  } catch {
    throw new Error(`${id}: extension folder has no .git directory`);
  }
  if (!gitDirStat.isDirectory()) throw new Error(`${id}: extension folder .git must be a directory`);
  const objectsDir = join(gitDir, "objects");
  let objectsStat;
  try {
    objectsStat = lstatSync(objectsDir);
  } catch (e) {
    throw new Error(`${id}: extension folder .git/objects cannot be read: ${escaped(e.message)}`);
  }
  if (!objectsStat.isDirectory()) throw new Error(`${id}: extension folder .git/objects must be a directory, not a symbolic link`);
  const objectsInfoDir = join(objectsDir, "info");
  let hasObjectsInfo = false;
  try {
    const infoStat = lstatSync(objectsInfoDir);
    if (!infoStat.isDirectory()) throw new Error(`${id}: extension folder .git/objects/info must be a directory, not a symbolic link`);
    hasObjectsInfo = true;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (hasObjectsInfo) {
    let hasAlternates = false;
    try {
      lstatSync(join(objectsInfoDir, "alternates"));
      hasAlternates = true;
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    if (hasAlternates) throw new Error(`${id}: extension git objects alternates file is not allowed`);
  }
  const configOverrides = [
    ["core.untrackedCache", "false"],
    ["core.ignoreStat", "false"],
    ["core.sparseCheckout", "false"],
    ...process.platform !== "win32" ? [["core.filemode", "true"], ["core.symlinks", "true"]] : []
  ];
  const gitEnv = {
    GIT_CEILING_DIRECTORIES: realStore,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_LFS_SKIP_SMUDGE: "1",
    LC_ALL: "C",
    GIT_CONFIG: void 0,
    GIT_CONFIG_PARAMETERS: void 0,
    GIT_CONFIG_COUNT: String(configOverrides.length)
  };
  configOverrides.forEach(([k, v], i) => {
    gitEnv[`GIT_CONFIG_KEY_${i}`] = k;
    gitEnv[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  const localGit = hookFreeGit(realFolder, git, GIT_TIMEOUT_MS, gitEnv);
  let absGitDir;
  let commonGitDir;
  let topLevel;
  try {
    const revLines = localGit("rev-parse", "--path-format=absolute", "--absolute-git-dir", "--git-common-dir", "--show-toplevel").replace(/\r?\n$/, "").split(/\r?\n/);
    if (revLines.length !== 3) throw new Error("unexpected rev-parse output");
    absGitDir = realpathSync(revLines[0]);
    commonGitDir = realpathSync(revLines[1]);
    topLevel = realpathSync(revLines[2]);
  } catch (e) {
    throw new Error(`${id}: git verification failed: ${gitStderr(e)}`);
  }
  if (absGitDir !== gitDir || commonGitDir !== gitDir || topLevel !== realFolder) {
    throw new Error(`${id}: extension git directory or worktree does not match the store folder`);
  }
  let headCommit;
  try {
    headCommit = localGit("rev-parse", "--verify", "--end-of-options", "HEAD^{commit}").trim().toLowerCase();
  } catch (e) {
    throw new Error(`${id}: store HEAD could not be verified: ${gitStderr(e)}`);
  }
  if (headCommit !== approvedCommit) {
    throw new Error(`${id}: store HEAD ${escaped(headCommit)} does not match approved commit ${approvedCommit}`);
  }
  let lsFiles;
  try {
    lsFiles = localGit("ls-files", "-v", "-z");
  } catch (e) {
    throw new Error(`${id}: index check failed: ${gitStderr(e)}`);
  }
  for (const entry of lsFiles.split("\0")) {
    if (!entry) continue;
    if (!entry.startsWith("H ")) {
      throw new Error(`${id}: store index has modified or hidden file flags`);
    }
  }
  let statusOut;
  try {
    statusOut = localGit("status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching");
  } catch (e) {
    throw new Error(`${id}: working tree check failed: ${gitStderr(e)}`);
  }
  if (statusOut.length > 0) {
    throw new Error(`${id}: extension store folder differs from approved commit ${approvedCommit}`);
  }
  let tree;
  try {
    tree = localGit("ls-tree", "-l", approvedCommit, "--", MANIFEST_FILE).trim();
  } catch (e) {
    throw new Error(`${id}: cannot read ${MANIFEST_FILE} at approved commit: ${gitStderr(e)}`);
  }
  const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64}) +(\d+)\tcedarloom-extension\.json$/.exec(tree);
  if (!match) throw new Error(`${id}: approved commit has no regular ${MANIFEST_FILE}`);
  const oid = match[2];
  const size = Number(match[3]);
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MANIFEST_BYTES) {
    throw new Error(`${id}: ${MANIFEST_FILE} exceeds ${MAX_MANIFEST_BYTES} bytes`);
  }
  let rawBlob;
  try {
    rawBlob = localGit("cat-file", "blob", oid);
  } catch (e) {
    throw new Error(`${id}: cannot read ${MANIFEST_FILE} blob: ${gitStderr(e)}`);
  }
  let blobManifest;
  try {
    blobManifest = JSON.parse(rawBlob);
  } catch (e) {
    throw new Error(`${id}: ${MANIFEST_FILE} at approved commit is invalid JSON: ${escaped(e.message)}`);
  }
  if (JSON.stringify(blobManifest) !== JSON.stringify(manifest)) {
    throw new Error(`${id}: stored manifest does not match approved commit ${approvedCommit}`);
  }
  return { realFolder, commit: approvedCommit, manifest, localGit };
}
function approvalOf(id, env = process.env) {
  try {
    const store = join(stateFolder(env), "extensions");
    if (!verifyStoreDir(store)) return null;
    const own = (o, key) => o !== null && typeof o === "object" && Object.hasOwn(o, key) ? o[key] : void 0;
    const record = own(readRegularJsonFile(join(store, "extensions.json"), "extensions.json"), id);
    const approvedCommit = own(record, "approvedCommit");
    if (own(record, "approved") !== true || typeof approvedCommit !== "string" || approvedCommit !== own(record, "commit")) return null;
    const settings = own(readRegularJsonFile(join(store, "settings.json"), "settings.json"), id) ?? null;
    return `${approvedCommit} ${createHash("sha256").update(JSON.stringify(settings)).digest("hex")}`;
  } catch {
    return null;
  }
}
export {
  MAX_JSON_FILE_BYTES,
  approvalOf,
  gitStderr,
  readRegularJsonFile,
  storeLock,
  verifyApprovedFolder,
  verifyStoreDir
};
