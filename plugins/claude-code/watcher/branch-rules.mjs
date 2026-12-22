import { join } from "node:path";
import { noRules } from "../providers/tracker/contract.mjs";
import { DIR, edited, readJson, writeJson } from "./common.mjs";
const BRANCH_RULES = join(DIR, "branch-rules.json");
const MAX_AGE_MS = 24 * 36e5;
const FIELDS = Object.keys(noRules());
const whole = (kept) => typeof kept?.rules === "object" && kept.rules !== null && FIELDS.every((f) => Object.hasOwn(kept.rules, f));
const fresh = (kept, now) => {
  const at = Date.parse(kept?.at ?? "");
  return whole(kept) && at <= now && now - at < MAX_AGE_MS;
};
function keptBranchRules(provider, login, repo, branch, now = Date.now(), file = BRANCH_RULES) {
  const key = JSON.stringify([provider.cloneUrl(repo).toLowerCase(), login, branch]);
  const kept = readJson(file, {})[key];
  if (fresh(kept, now)) return kept.rules;
  const rules = provider.branchRules(repo, branch);
  edited(file, () => {
    const all = readJson(file, {});
    const others = Object.entries(all).filter(([k, v]) => k !== key && Date.parse(v?.at ?? "") > now - MAX_AGE_MS);
    const newer = whole(all[key]) && Date.parse(all[key].at) > now;
    writeJson(file, Object.fromEntries([...others, [key, newer ? all[key] : { at: new Date(now).toISOString(), rules }]]));
  });
  return rules;
}
export {
  keptBranchRules
};
