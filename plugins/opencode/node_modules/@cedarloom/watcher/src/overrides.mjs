import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, edited, writeJson } from "./common.mjs";
const OVERRIDES = join(DIR, "overrides.json");
function readOverrides() {
  let text;
  try {
    text = readFileSync(OVERRIDES, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return {};
    throw e;
  }
  const file = JSON.parse(text);
  const valid = (v) => typeof v === "object" && v !== null && ["cli", "app"].includes(v.from) && typeof v.at === "string" && (v.until === void 0 || Number.isFinite(Date.parse(v.until))) && Array.isArray(v.texts) && v.texts.every((t) => typeof t === "string");
  if (typeof file !== "object" || file === null || Array.isArray(file) || !Object.values(file).every(valid)) throw new Error(`${OVERRIDES}: not an object of task overrides { from, at, until?, texts }, fix or remove it`);
  return file;
}
const storedOf = (overrides, task) => Object.entries(overrides).find(([k]) => k.toLowerCase() === task.toLowerCase())?.[1];
const expired = (o, now) => o.until !== void 0 && Date.parse(o.until) <= now;
function clearExpired(now = Date.now()) {
  if (!existsSync(OVERRIDES) || !Object.values(readOverrides()).some((o) => expired(o, now))) return [];
  return edited(OVERRIDES, () => {
    const all = readOverrides();
    const gone = Object.keys(all).filter((k) => expired(all[k], now));
    if (gone.length) writeJson(OVERRIDES, Object.fromEntries(Object.entries(all).filter(([k]) => !gone.includes(k))));
    return gone;
  });
}
export {
  OVERRIDES,
  clearExpired,
  expired,
  readOverrides,
  storedOf
};
