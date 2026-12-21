import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ownerPath } from "../core/config.mjs";
import { ownerFiles } from "../core/state.mjs";
import { DIR, log, readJson, writeJson } from "./common.mjs";
const SEEN = join(DIR, "owner-settings.json");
const textOf = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};
function settingsOf(doc, path = []) {
  if (path.length && ownerPath(path)) return { [path.join(".")]: JSON.stringify(doc) };
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return {};
  return Object.assign({}, ...Object.entries(doc).map(([k, v]) => settingsOf(v, [...path, k])));
}
function ownerSettingsNow(env = process.env) {
  const [config = "", overrides = ""] = ownerFiles(env);
  const text = textOf(config);
  let parsed;
  try {
    parsed = text === null ? {} : settingsOf(JSON.parse(text));
  } catch {
    parsed = { [config]: text ?? "" };
  }
  const kept = textOf(overrides);
  return { ...parsed, ...kept === null ? {} : { "overrides.json": kept } };
}
function noteOwnerSettings(env = process.env, seen = SEEN) {
  const now = ownerSettingsNow(env);
  const before = readJson(seen, null);
  writeJson(seen, now);
  if (before === null) return [];
  const changed = [.../* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => before[k] !== now[k]).sort();
  if (changed.length) log(`owner settings changed: ${changed.join(", ")}. If you did not change them, a session did: check them with cedarloom config show and cedarloom model, and set them back`, "warn");
  return changed;
}
export {
  noteOwnerSettings,
  ownerSettingsNow
};
