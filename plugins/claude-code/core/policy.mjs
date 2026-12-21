import { execFileSync } from "node:child_process";
import { ISSUE_PROVIDERS, REPOSITORY_PROVIDERS } from "../providers/tracker/contract.mjs";
import { OWNER_KIND_NAMES, OWNER_KINDS } from "./owner-paths.mjs";
const OWNER_ONLY = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].paths);
const CHECK_DEFINITIONS = [".github/workflows", ".github/actions", ".gitlab-ci.yml", ".gitlab", ".gitea/workflows", ".gitea/actions", ".forgejo/workflows", ".forgejo/actions", "azure-pipelines.yml", "azure-pipelines.yaml", ".azuredevops"];
const CHECK_DEFINITION_NAMES = [".devcontainer", ".devcontainer.json"];
const OWNER_ONLY_NAMES = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].names);
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const escaped = (text, to = "?") => typeof to === "string" ? text.replace(CONTROL, to) : text.replace(CONTROL, to);
const printableJson = (value, space) => JSON.stringify(value, null, space).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));
const BRANCH = /^(?!-)(?!.*\.\.)(?!HEAD$)[A-Za-z0-9._/-]+$/;
const RATE_LIMIT = /API rate limit (already )?exceeded|secondary rate limit|was submitted too quickly|HTTP 429/i;
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
const PROVIDER_ENV = Object.fromEntries([...Object.entries(REPOSITORY_PROVIDERS), ...Object.entries(ISSUE_PROVIDERS)].map(([name, p]) => [name, p.env]));
const ELSEWHERE = new Set(Object.values(PROVIDER_ENV).flatMap((env) => env.repo));
const childEnv = () => {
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
const watcherEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !ELSEWHERE.has(k) && !REPO_VARS.test(k))), GIT_TERMINAL_PROMPT: "0" });
const keep = (map, key, value) => {
  map.delete(key);
  map.set(key, value);
  for (const old of map.keys()) {
    if (map.size <= 500) break;
    map.delete(old);
  }
  return value;
};
function sh(cwd, cmd, args, timeout = 12e4, env = {}, encoding = "utf8", input) {
  return execFileSync(cmd, args, { cwd, env: { ...childEnv(), ...env }, encoding, ...input === void 0 ? { stdio: ["ignore", "pipe", "pipe"] } : { input: Buffer.from(input), stdio: ["pipe", "pipe", "pipe"] }, maxBuffer: encoding === "buffer" ? 128 << 20 : 64 << 20, timeout, killSignal: "SIGKILL" });
}
const settings = (output) => output.split("\0").flatMap((entry, i, all) => i % 2 ? [[all[i - 1] ?? "", ...entry.split(/\n(.*)/s)]] : []);
const OWN = ["local", "worktree"];
const redacted = (key) => escaped(key.replace(/^([^.]+)\..+\.([^.]+)$/s, "$1.*.$2"));
const PROMISOR = /^(?:remote\.(.+)\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
const partialClone = (found) => found.some(([, key]) => PROMISOR.test(key));
export {
  BRANCH,
  CHECK_DEFINITIONS,
  CHECK_DEFINITION_NAMES,
  OWN,
  OWNER_ONLY,
  OWNER_ONLY_NAMES,
  PROVIDER_ENV,
  RATE_LIMIT,
  childEnv,
  escaped,
  keep,
  partialClone,
  printableJson,
  redacted,
  settings,
  sh,
  watcherEnv
};
