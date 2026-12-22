import { checkItem, filePlan, publicProblem } from "./plan.mjs";
import { isOwnAuthor, PLAN_TITLE } from "./watch.mjs";
const MAX_DRAFTS = 10;
function mergesSince(history, head) {
  if (head === void 0) return 0;
  const end = history.findIndex((c) => c.oid === head);
  return history.slice(0, end < 0 ? void 0 : end).filter((c) => !c.bot).length;
}
const CHANGE_PAGE = 10;
function issueChange(items, self, labels, appBot) {
  const own = [labels.fromBacklog, labels.fromMaintain].map((l) => l.toLowerCase());
  return items.length >= CHANGE_PAGE || items.some((i) => !isOwnAuthor(i.user?.login, self, appBot) || !(i.title.startsWith(PLAN_TITLE) && i.labels.some((l) => own.includes(l.toLowerCase()))));
}
function fileRunPlan({ repo, drafts, gh, now }) {
  const list = [], dropped = [];
  for (const [i, draft] of drafts.entries()) {
    if (i >= MAX_DRAFTS) {
      dropped.push(`draft ${i + 1}: over the cap of ${MAX_DRAFTS} drafts`);
      continue;
    }
    try {
      const item = checkItem(typeof draft === "object" && draft ? draft : {}, `draft ${i + 1}`);
      const unfit = publicProblem([item.key, item.title, item.why, item.impact, item.evidence, item.body].join("\n"), []);
      if (unfit) dropped.push(`draft ${i + 1}: ${unfit}`);
      else list.push(item);
    } catch (e) {
      dropped.push(e.message);
    }
  }
  return { ...filePlan({ repo, kind: "maintain", source: "fromMaintain", list, gh, now, apply: true }), dropped };
}
export {
  CHANGE_PAGE,
  MAX_DRAFTS,
  fileRunPlan,
  issueChange,
  mergesSince
};
