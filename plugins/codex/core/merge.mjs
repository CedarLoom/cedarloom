import { sameRepo } from "../shared/repository.mjs";
const GOOD = ["SUCCESS", "SKIPPED", "NEUTRAL"];
const FAILED = ["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ERROR"];
function checkStates(checks) {
  const startOf = (c) => [c.startedAt, c.completedAt].map(Date.parse).find((at) => at > 0) ?? Infinity;
  const stateOf = (c) => c.state === "pending" ? "pending" : GOOD.includes(c.conclusion ?? "") ? "green" : "red";
  const RANK = { green: 0, pending: 1, red: 2 };
  const rank = (c) => stateOf(c) === "red" && FAILED.includes(c.conclusion ?? "") ? 3 : RANK[stateOf(c)];
  const newest = /* @__PURE__ */ new Map();
  for (const c of checks) {
    const key = checkKey(c);
    const kept = newest.get(key);
    if (!kept || startOf(kept) < startOf(c) || startOf(kept) === startOf(c) && rank(kept) < rank(c)) newest.set(key, c);
  }
  return [...newest.values()].map((c) => ({ name: c.name, state: stateOf(c), conclusion: c.conclusion ?? "" }));
}
const checkKey = (c) => c.workflow === null ? `status
${c.name}` : `run
${c.name}
${c.workflow}`;
function superseded(checks, runs, repo) {
  const mine = runs.filter((r) => sameRepo(r.headRepository, repo));
  const byId = new Map(mine.map((r) => [r.id, r]));
  return checks.map((c) => {
    const run = c.runId === null ? void 0 : byId.get(c.runId);
    const newer = run && mine.some((r) => r.workflowId === run.workflowId && r.event === run.event && r.id > run.id && r.status !== "completed");
    return newer ? { ...c, state: "pending", conclusion: null } : c;
  });
}
function ownChecks(checks, repo, headOf) {
  return checks.flatMap((c) => {
    if (!c.workflow || c.runId === null) return [c];
    const head = headOf(c.runId);
    if (head === null) return [{ ...c, state: "pending", conclusion: null }];
    return sameRepo(head, repo) ? [c] : [];
  });
}
export {
  FAILED,
  checkKey,
  checkStates,
  ownChecks,
  superseded
};
