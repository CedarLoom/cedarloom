import { readFileSync } from "node:fs";
import { secretUrl } from "../../core/config.mjs";
import { escaped } from "../../core/policy.mjs";
const failure = (e) => escaped(String(e.stderr || e.message).trim().split("\n")[0] ?? "");
function userNotify(userFile, key, what, log) {
  if (userFile === void 0) return void 0;
  try {
    return JSON.parse(readFileSync(userFile, "utf8")).notify?.[key];
  } catch (e) {
    if (e.code === "ENOENT") return void 0;
    log(`${what} not sent: the user config was not read`, "warn");
    return void 0;
  }
}
function notifyUrl(userFile, key, what, log) {
  const url = userNotify(userFile, key, what, log);
  if (url === void 0) return void 0;
  if (secretUrl(url)) return url;
  log(`${what} not sent: notify.${key} is no https URL as the config needs`, "warn");
  return void 0;
}
async function send(url, init, what, log) {
  let why = null;
  try {
    const r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(3e4) });
    await r.body?.cancel();
    if (!r.ok) why = `HTTP ${r.status}`;
  } catch (e) {
    why = failure(e);
  }
  if (why !== null) log(`${what} not sent: ${why}`, "warn");
  return why;
}
export {
  failure,
  notifyUrl,
  send,
  userNotify
};
