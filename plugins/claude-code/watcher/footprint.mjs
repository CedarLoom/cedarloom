import { existsSync, readFileSync, statSync } from "node:fs";
import { devNull } from "node:os";
import { join } from "node:path";
import { hookFreeGit } from "../core/git.mjs";
import { cloneOf, DIR, watchedClones, writeJson } from "./common.mjs";
import { fold, read, tasksFile } from "./tasks.mjs";
const DAY = 864e5;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const WINDOW_DAYS = 90, MIN_TASKS = 40, MIN_ABOVE = 10;
const PERCENTILES = [50, 75, 90];
const LEFT_OUT = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|npm-shrinkwrap\.json|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock|Pipfile\.lock|bun\.lockb?)$|(?:^|\/)(?:tests?|__tests__|__snapshots__|__generated__|generated|dist|node_modules)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)\.[^/]+$|\.snap$|\.min\.(?:js|css)$|\.(?:map|pb\.go)$|\.generated\./i;
const FOOTPRINT_REASON = "its diff footprint is";
const counted = (path) => !LEFT_OUT.test(path);
const ASSET = /\.(?:png|jpe?g|gif|ico|webp|avif|bmp|tiff?|heic|pdf|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|7z|tar|jar|mp[34]|mov|webm|wav|ogg|flac|wasm|docx?|xlsx?|pptx?)$/i;
function footprintOf(numstat) {
  return numstat.split("\0").filter(Boolean).reduce((sum, row) => {
    const [added = "", deleted = "", ...path] = row.split("	");
    const name = path.join("	");
    if (!counted(name)) return sum;
    return added === "-" ? sum + (ASSET.test(name) ? 0 : Infinity) : sum + (Number(added) || 0) + (Number(deleted) || 0);
  }, 0);
}
function footprintBetween(tree, base, head) {
  try {
    const git = hookFreeGit(tree);
    const attributes = git("rev-parse", "--path-format=absolute", "--git-path", "info/attributes").trim();
    if (existsSync(attributes) && statSync(attributes).size > 0) return Infinity;
    const plain = [`--attr-source=${git("hash-object", "-t", "tree", devNull).trim()}`, "-c", `core.attributesFile=${devNull}`, "-c", "core.bigFileThreshold=1g"];
    return footprintOf(git(...plain, "diff", "--numstat", "-z", "--no-renames", base, head));
  } catch {
    return Infinity;
  }
}
function thresholdOf(rows) {
  if (rows.length < MIN_TASKS) return null;
  const sorted = rows.map((r) => r.footprint).toSorted((a, b) => a - b);
  const rate = (part) => part.length ? part.filter((r) => r.fixed).length / part.length : 0;
  const found = PERCENTILES.map((p) => sorted[Math.ceil(p / 100 * sorted.length) - 1]).filter((v) => {
    const above = rows.filter((r) => r.footprint > v), rest = rows.filter((r) => r.footprint <= v);
    return above.length >= MIN_ABOVE && rate(above) > 0 && rate(above) >= 2 * rate(rest);
  });
  return found.length ? Math.min(...found) : null;
}
function footprintThreshold(events, now = Date.now()) {
  const since = new Date(now - WINDOW_DAYS * DAY).toISOString();
  const merges = new Map(events.flatMap((e) => e.event === "closed" && e.state === "merged" && typeof e.mergeCommit === "string" && SHA.test(e.mergeCommit) ? [[`${e.repo.toLowerCase()}#${e.pr}`, e.mergeCommit]] : []));
  const clones = new Map(watchedClones().map((c) => [c.repo.toLowerCase(), c.clone]));
  const rows = fold(events).filter((t) => t.outcome === "merged" && t.end !== null && t.end >= since).flatMap((t) => {
    const merge = merges.get(`${t.repo.toLowerCase()}#${t.pr}`);
    try {
      const clone = clones.get(t.repo.toLowerCase()) ?? cloneOf(t.repo, void 0, false);
      const footprint = merge === void 0 || clone === void 0 ? Infinity : footprintBetween(clone, `${merge}^1`, merge);
      return Number.isFinite(footprint) ? [{ footprint, fixed: t.fixedAfter !== null || t.reverted !== null }] : [];
    } catch {
      return [];
    }
  });
  return thresholdOf(rows);
}
const CACHE = join(DIR, "footprint.json");
function cachedThreshold(now = Date.now()) {
  try {
    const kept = JSON.parse(readFileSync(CACHE, "utf8"));
    if (typeof kept.at === "number" && now - kept.at < 36e5 && (kept.threshold === null || typeof kept.threshold === "number")) return kept.threshold;
  } catch {
  }
  try {
    const threshold = footprintThreshold(read(tasksFile()), now);
    writeJson(CACHE, { at: now, threshold });
    return threshold;
  } catch {
    return null;
  }
}
export {
  FOOTPRINT_REASON,
  cachedThreshold,
  footprintBetween,
  footprintThreshold
};
