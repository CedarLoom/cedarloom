import { execFile, execFileSync } from "node:child_process";
import { createPrivateKey, sign } from "node:crypto";
import { realpathSync } from "node:fs";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { assertSafeUrl } from "../http.mjs";
import { watcherEnv } from "../../../core/policy.mjs";
const SELF = fileURLToPath(import.meta.url);
const OWNER_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/;
const TOKEN_CHARS = /^[\x21-\x7e]{10,500}$/;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/;
const APP_SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?$/;
const CLIENT_ID = /^[A-Za-z0-9._-]{1,100}$/;
const MINUTE = 6e4;
const CALL_MS = 15e3;
function normalizeHost(host = "github.com") {
  const name = host.toLowerCase().trim();
  if (!HOST_LABEL.test(name)) throw new Error("GH_HOST is no host name");
  if (name === "www.github.com" || name === "ssh.github.com") return "github.com";
  return name;
}
function apiBase(host = "github.com") {
  const name = normalizeHost(host);
  return name === "github.com" ? "https://api.github.com" : name.endsWith(".ghe.com") ? `https://api.${name}` : `https://${name}/api/v3`;
}
function appJwt(client, privateKeyPem) {
  let key;
  try {
    key = createPrivateKey(privateKeyPem);
  } catch {
    throw new Error("the GitHub App key is no private key");
  }
  if (key.asymmetricKeyType !== "rsa") throw new Error("the GitHub App key is no RSA private key");
  const now = Math.floor(Date.now() / 1e3);
  const part = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const signed = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: client })}`;
  return `${signed}.${sign("sha256", Buffer.from(signed), key).toString("base64url")}`;
}
async function appRequest(jwt, api, step, path, expected, body, signal) {
  const url = `${api}${path}`;
  assertSafeUrl(url);
  let res;
  try {
    res = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${jwt}`, ...body ? { "Content-Type": "application/json" } : {} },
      ...body ? { body: JSON.stringify(body) } : {},
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(CALL_MS)]) : AbortSignal.timeout(CALL_MS)
    });
  } catch (e) {
    const cause = e.cause?.code;
    throw new Error(`the ${step} at ${api} failed (${typeof cause === "string" ? cause : e.name})`);
  }
  if (res.status !== expected) throw new Error(`the ${step} answered HTTP ${res.status}`);
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`the ${step} answered no JSON`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error(`the ${step} answered no JSON object`);
  return data;
}
async function mintAppToken({ client, privateKeyPem, api, ownerRepo, permissions, signal }) {
  if (!OWNER_REPO.test(ownerRepo)) throw new Error(`${ownerRepo} is not a valid owner/repo`);
  const [owner, repo] = ownerRepo.split("/");
  if (!owner || !repo || repo === "." || repo === "..") throw new Error(`${ownerRepo} is not owner/repo`);
  const jwt = appJwt(client, privateKeyPem);
  const installation = (await appRequest(jwt, api, "installation lookup", `/repos/${owner}/${repo}/installation`, 200, void 0, signal))["id"];
  if (!Number.isSafeInteger(installation) || installation <= 0) throw new Error("the installation lookup answered no installation id");
  const minted = await appRequest(jwt, api, "token request", `/app/installations/${installation}/access_tokens`, 201, { repositories: [repo], permissions }, signal);
  const token = minted["token"];
  if (typeof token !== "string" || !TOKEN_CHARS.test(token)) throw new Error("the token request answered no valid token");
  const expiresAt = Math.min(Date.parse(String(minted["expires_at"] ?? "")), Date.now() + 60 * MINUTE);
  if (!(expiresAt >= Date.now() + 20 * MINUTE)) throw new Error("the token request answered an expires_at less than 20 minutes ahead");
  if (minted["repository_selection"] !== void 0 && minted["repository_selection"] !== "selected") throw new Error(`the token request was not limited to selected repositories (${String(minted["repository_selection"])})`);
  if (minted["permissions"] !== void 0) {
    const got = minted["permissions"];
    if (typeof got !== "object" || got === null || Array.isArray(got)) throw new Error("the token request answered invalid permissions");
    const extra = Object.keys(got).filter((k) => !Object.hasOwn(permissions, k) && !(k === "metadata" && got[k] === "read"));
    if (extra.length || Object.entries(permissions).some(([k, v]) => got[k] !== v)) throw new Error("the token request answered other permissions than those asked");
  }
  return { token, expiresAt };
}
async function appLogin({ client, privateKeyPem, api, signal }) {
  const data = await appRequest(appJwt(client, privateKeyPem), api, "app lookup", "/app", 200, void 0, signal);
  if (data["client_id"] !== client) throw new Error("the app lookup answered another client_id than the configured App's");
  const slug = data["slug"];
  if (typeof slug !== "string" || !APP_SLUG.test(slug)) throw new Error("the app lookup answered no App slug");
  return `${slug.toLowerCase()}[bot]`;
}
const answer = (out) => {
  try {
    return JSON.parse(out);
  } catch {
    throw new Error("the GitHub App call answered no JSON");
  }
};
const childError = (stderr) => new Error(String(stderr ?? "").trim().split("\n")[0] || "the GitHub App call failed");
const late = (ms) => new Error(`the GitHub App call ran past ${Math.ceil(ms / 1e3)} seconds`);
function appSync(kind, input, ms) {
  if (ms <= 0) throw new Error("no time was left for the GitHub App call");
  let out;
  try {
    out = execFileSync(process.execPath, [SELF, kind], { input: JSON.stringify(input), env: watcherEnv(), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: ms, killSignal: "SIGKILL", windowsHide: true });
  } catch (e) {
    const { code, stderr } = e;
    throw code === "ETIMEDOUT" ? late(ms) : childError(stderr);
  }
  return answer(out);
}
const mintInChild = (input, env, ms, signal) => new Promise((resolve, reject) => {
  const child = execFile(process.execPath, [SELF, "mint"], { env, encoding: "utf8", timeout: ms, killSignal: "SIGKILL", windowsHide: true, signal }, (e, out, stderr) => {
    if (e) {
      reject(e.killed && !signal.aborted ? late(ms) : childError(stderr));
      return;
    }
    try {
      resolve(answer(out));
    } catch (x) {
      reject(x);
    }
  });
  child.stdin?.end(JSON.stringify(input));
});
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
function appInput(raw, kind) {
  const field = (name) => typeof raw === "object" && raw !== null ? raw[name] : void 0;
  const str = (name, pattern) => {
    const v = field(name);
    if (typeof v !== "string" || !v || pattern && !pattern.test(v)) throw new Error(`the GitHub App input has no valid ${name}`);
    return v;
  };
  const api = str("api");
  let parsed;
  try {
    parsed = new URL(api);
  } catch {
    throw new Error("the GitHub App input has no valid api");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || /[?#]/.test(api)) throw new Error("the GitHub App input has no valid api");
  assertSafeUrl(api);
  const base = { client: str("client", CLIENT_ID), privateKeyPem: str("privateKeyPem"), api };
  if (kind === "login") return base;
  const p = field("permissions");
  const perm = (name) => typeof p === "object" && p !== null ? p[name] : void 0;
  const keys = typeof p === "object" && p !== null ? Object.keys(p) : [];
  const contents = perm("contents");
  const pulls = perm("pull_requests");
  if (contents !== "read" && contents !== "write" || pulls !== void 0 && pulls !== "write" || keys.some((k) => k !== "contents" && k !== "pull_requests")) throw new Error("the GitHub App input has no valid permissions");
  return { ...base, ownerRepo: str("ownerRepo", OWNER_REPO), permissions: { contents, ...pulls ? { pull_requests: pulls } : {} } };
}
if (isMain()) {
  const kind = process.argv[2];
  try {
    if (kind !== "mint" && kind !== "login") throw new Error("usage: app.mjs mint|login, with the input as JSON on stdin");
    let raw;
    try {
      raw = JSON.parse(await text(process.stdin));
    } catch {
      throw new Error("the GitHub App input is no JSON");
    }
    const input = appInput(raw, kind);
    process.stdout.write(JSON.stringify(kind === "mint" ? await mintAppToken(input) : await appLogin(input)));
  } catch (e) {
    console.error(String(e.message).split("\n")[0]);
    process.exitCode = 2;
  }
}
export {
  apiBase,
  appInput,
  appLogin,
  appSync,
  mintAppToken,
  mintInChild,
  normalizeHost
};
