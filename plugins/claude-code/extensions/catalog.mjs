import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { escaped } from "../core/policy.mjs";
import { descriptionRule, FULL_SHA, ID, isObject, parseUrl } from "./manifest.mjs";
const DEFAULT_CATALOG = fileURLToPath(new URL("../core/extension-catalog.json", import.meta.url));
const TOP_KEYS = ["extensions"];
const ENTRY_KEYS = ["id", "repository", "commit", "description"];
const own = (o, key) => Object.hasOwn(o, key) ? o[key] : void 0;
const unknownKeys = (o, allowed) => Object.keys(o).filter((k) => !k.startsWith("//") && !allowed.includes(k));
function loadCatalog(file = DEFAULT_CATALOG) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (e) {
    throw new Error(`extension catalog: cannot read ${escaped(file)}: ${escaped(e.message)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`extension catalog: invalid JSON: ${escaped(e.message)}`);
  }
  if (!isObject(parsed)) throw new Error("extension catalog: must be a JSON object");
  const badTop = unknownKeys(parsed, TOP_KEYS);
  if (badTop.length) throw new Error(`extension catalog: unknown key ${escaped(badTop[0])}`);
  const list = own(parsed, "extensions");
  if (!Array.isArray(list)) throw new Error("extension catalog: extensions must be a list");
  const seen = /* @__PURE__ */ new Set();
  const entries = [];
  list.forEach((rawEntry, i) => {
    const at = `extension catalog: extensions[${i}]`;
    if (!isObject(rawEntry)) throw new Error(`${at} must be an object`);
    const badKeys = unknownKeys(rawEntry, ENTRY_KEYS);
    if (badKeys.length) throw new Error(`${at}: unknown key ${escaped(badKeys[0])}`);
    const id = own(rawEntry, "id");
    if (typeof id !== "string" || !ID.test(id)) throw new Error(`${at}.id: invalid extension id`);
    if (seen.has(id)) throw new Error(`${at}.id: duplicate id ${id}`);
    seen.add(id);
    const repository = own(rawEntry, "repository");
    if (typeof repository !== "string" || parseUrl(repository) === null) throw new Error(`${at}.repository: invalid git URL`);
    const commit = own(rawEntry, "commit");
    if (typeof commit !== "string" || !FULL_SHA.test(commit)) throw new Error(`${at}.commit: must be a full 40- or 64-character lowercase hex commit id`);
    const description = own(rawEntry, "description");
    if (description !== void 0 && !descriptionRule(description)) throw new Error(`${at}.description: invalid description`);
    entries.push(description === void 0 ? { id, repository, commit } : { id, repository, commit, description });
  });
  return entries.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
function catalogStatus(catalog, id, source, commit) {
  const entry = catalog.find((e) => e.id === id);
  if (!entry || entry.repository !== source) return "unlisted";
  return entry.commit === commit ? "match" : "different-commit";
}
export {
  DEFAULT_CATALOG,
  catalogStatus,
  loadCatalog
};
