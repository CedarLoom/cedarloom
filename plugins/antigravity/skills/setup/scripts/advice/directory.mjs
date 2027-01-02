import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { codexTables } from "@cedarloom/hosts/agent/codex";
import { DIRECTORY_ID, directoryItems, githubRepo, ratingOf, SHA } from "@cedarloom/extensions/directory";
import { PLUGIN_ID } from "@cedarloom/hosts/host";
import { sameRepo } from "@cedarloom/shared/repository";
import { codexFolder, installedList } from "./installed.mjs";
import { isObject } from "@cedarloom/shared/is-object";
const idSegment = (part) => part.replace(/[._/]/g, (c) => `_${c.charCodeAt(0).toString(16)}`);
const cleanPath = (path) => path.split("/").filter((p) => p && p !== ".").join("/");
const locationId = (repo, path) => `gh.${[...repo.split("/"), ...path ? path.split("/") : []].map(idSegment).join(".")}`.toLowerCase();
const readListing = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw new Error(`${file}: not read: ${e.message}`);
  }
  return void 0;
};
function pluginItem(agent, plugin, marketSource, catalogFile, sha, shaOfMarket = false) {
  const name = plugin.slice(0, plugin.lastIndexOf("@"));
  const marketRepo = githubRepo(marketSource);
  const listed = catalogFile ? readListing(catalogFile)?.plugins : void 0;
  const source = Array.isArray(listed) ? listed.filter(isObject).find((p) => p["name"] === name)?.["source"] : void 0;
  const repo = typeof source === "string" ? marketRepo : isObject(source) ? githubRepo(source["repo"] ?? source["url"]) : void 0;
  const path = cleanPath(typeof source === "string" ? source : isObject(source) && typeof source["path"] === "string" ? source["path"] : "");
  const location = repo && locationId(repo, path), own = marketRepo && locationId(marketRepo, "");
  const inMarket = typeof source === "string" || !!repo && sameRepo(repo, marketRepo);
  return {
    kind: "plugin",
    name: plugin,
    agent,
    source: repo ? path ? `${repo}/${path}` : repo : null,
    id: source === void 0 ? null : location && location !== own ? location : own ? `${own}._.${idSegment(name).toLowerCase()}` : null,
    commit: typeof sha === "string" && SHA.test(sha) && (!shaOfMarket || inMarket) ? sha : null
  };
}
function installedItems() {
  const items = [];
  const lock = readListing(join(homedir(), ".agents", ".skill-lock.json"));
  for (const [name, s] of Object.entries(isObject(lock) && isObject(lock["skills"]) ? lock["skills"] : {})) {
    if (!isObject(s) || s["sourceType"] === "local") continue;
    const repo = s["sourceType"] === "github" ? githubRepo(s["source"]) : void 0;
    const path = typeof s["skillPath"] === "string" ? cleanPath(dirname(s["skillPath"])) : void 0;
    items.push({
      kind: "skill",
      name,
      source: repo ? path ? `${repo}/${path}` : repo : typeof s["source"] === "string" ? s["source"] : null,
      id: repo && path !== void 0 ? locationId(repo, path) : null,
      commit: null
    });
  }
  const recordsFile = installedList();
  const records = readListing(recordsFile), markets = readListing(join(dirname(recordsFile), "known_marketplaces.json"));
  for (const [plugin, list] of Object.entries(isObject(records) && isObject(records["plugins"]) ? records["plugins"] : {})) {
    const installs = Array.isArray(list) ? list.filter(isObject) : [];
    const record = installs.find((r) => r["scope"] === "user") ?? installs[0];
    if (plugin === PLUGIN_ID || !plugin.includes("@") || !record) continue;
    const market = isObject(markets) ? markets[plugin.slice(plugin.lastIndexOf("@") + 1)] : void 0;
    const source = isObject(market) && isObject(market["source"]) ? market["source"]["repo"] ?? market["source"]["url"] : void 0;
    const location = isObject(market) && typeof market["installLocation"] === "string" ? market["installLocation"] : void 0;
    items.push(pluginItem("Claude Code", plugin, source, location && join(location, ".claude-plugin", "marketplace.json"), record["gitCommitSha"]));
  }
  const tables = codexTables();
  for (const header of tables.keys()) {
    const plugin = /^plugins\."([^"]+@[^"/]+)"$/.exec(header)?.[1];
    if (!plugin || plugin === PLUGIN_ID) continue;
    const market = plugin.slice(plugin.lastIndexOf("@") + 1);
    const clone = join(codexFolder(), ".tmp", "marketplaces", market);
    const revision = readListing(join(clone, ".codex-marketplace-install.json"))?.revision;
    items.push(pluginItem("Codex", plugin, tables.get(`marketplaces.${market}`)?.["source"]?.replace(/^"|"$/g, ""), join(clone, ".claude-plugin", "marketplace.json"), revision, true));
  }
  return items;
}
async function directoryAdvice() {
  let items, listed;
  try {
    items = installedItems();
    if (!items.length) return [];
    listed = await directoryItems();
  } catch (e) {
    return [`skip Directory ratings not read: ${e.message}`];
  }
  return Promise.all(items.map(async ({ kind, name, agent, source, id, commit }) => {
    const label = `Directory: ${name} (${kind}${agent ? ` in ${agent}` : ""}${source ? `, ${source}` : ""})`;
    const entry = id && DIRECTORY_ID.test(id) ? listed.find((i) => i.kind === kind && i.id === id) : void 0;
    if (!entry) return `note ${label}: unrated`;
    let rating;
    try {
      rating = await ratingOf(entry);
    } catch (e) {
      return `skip ${label}: rating not read: ${e.message}`;
    }
    const differs = rating.ratedCommit && commit && rating.ratedCommit !== commit ? `, installed commit ${commit.slice(0, 12)} is not the rated ${rating.ratedCommit.slice(0, 12)}` : "";
    return `note ${label}: score ${rating.score}, ${rating.flags.length ? `flags ${rating.flags.join(", ")}` : "no flags"}${differs}`;
  }));
}
export {
  directoryAdvice
};
