import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, edited, readJson, repoConfig, writeJson } from "./common.mjs";
import { entryOf, refOf } from "./queue.mjs";
const PLANNED = join(DIR, "batches.json");
const HAND = join(DIR, "batch-hand.json");
const BATCH_USAGE = "batch [list] | batch start <owner/repo#n> <owner/repo#n>... | batch drop <owner/repo#n>";
const handGroups = (repo) => readJson(HAND, []).flatMap((group) => {
  const entries = group.map(entryOf);
  return entries.every((e) => e !== null && !e.key && e.tracker.toLowerCase() === repo.toLowerCase()) ? [entries.map((e) => e.n)] : [];
});
function settleHand(repo, numbers) {
  edited(HAND, () => {
    const groups = readJson(HAND, []);
    const taken = new Set(numbers.map((n) => refOf(repo, n, false).toLowerCase()));
    const kept = groups.flatMap((g) => {
      const rest = g.filter((r) => !taken.has(r.toLowerCase()));
      return rest.length === g.length ? [g] : rest.length > 1 ? [rest] : [];
    });
    if (JSON.stringify(kept) !== JSON.stringify(groups)) writeJson(HAND, kept);
  });
}
function recordPlan(repo, batches) {
  mkdirSync(DIR, { recursive: true, mode: 448 });
  edited(PLANNED, () => {
    const plans = readJson(PLANNED, {}), at = repo.toLowerCase();
    if (JSON.stringify(plans[at]?.batches ?? []) === JSON.stringify(batches)) return;
    if (batches.length) plans[at] = { repo, read: (/* @__PURE__ */ new Date()).toISOString(), batches };
    else delete plans[at];
    writeJson(PLANNED, plans);
  });
}
function batchCommand(rest) {
  const [verb = "list", ...issues] = rest;
  if (verb === "list" && !issues.length) return { planned: Object.values(readJson(PLANNED, {})), hand: readJson(HAND, []) };
  const entries = issues.map(entryOf);
  if (!["start", "drop"].includes(verb) || entries.some((e) => e === null || e.key) || (verb === "start" ? entries.length < 2 : entries.length !== 1)) throw new Error(`usage: cedarloom.mjs ${BATCH_USAGE}`);
  const refs = entries.map((e) => refOf(e.tracker, e.n, false));
  mkdirSync(DIR, { recursive: true, mode: 448 });
  return edited(HAND, () => {
    const groups = readJson(HAND, []);
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    if (verb === "drop") {
      const kept = groups.filter((g) => !g.some((r) => same(r, refs[0])));
      if (kept.length === groups.length) throw new Error(`${refs[0]} is in no group started by hand`);
      writeJson(HAND, kept);
      return { hand: kept };
    }
    const repo = entries[0].tracker;
    if (entries.some((e) => !same(e.tracker, repo))) throw new Error("a batch holds issues of one repository");
    if (new Set(refs.map((r) => r.toLowerCase())).size !== refs.length) throw new Error("a batch names each issue once");
    const known = refs.find((r) => groups.some((g) => g.some((o) => same(o, r))));
    if (known) throw new Error(`${known} is in a group started by hand already: cedarloom batch drop ${known}`);
    const read = repoConfig(repo);
    if (!read) throw new Error(`${repo}: its default branch was not read`);
    if (!read.cfg.flow.batch.enabled) throw new Error(`${repo}: flow.batch.enabled is off; set it in the user or local config`);
    writeJson(HAND, [...groups, refs]);
    return { hand: [...groups, refs] };
  });
}
export {
  BATCH_USAGE,
  batchCommand,
  handGroups,
  recordPlan,
  settleHand
};
