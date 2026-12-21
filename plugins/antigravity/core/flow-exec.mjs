import { lstatSync, mkdtempSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, parse, sep } from "node:path";
import {
  BRANCH_SUCCESS_OUTCOMES,
  effectiveGateFor,
  FLOW,
  FlowAccessError,
  FlowValidationError,
  isAgentStep,
  nextStep,
  TRANSITION_OUTCOMES,
  templateAt,
  validateFlowTemplate
} from "./flow.mjs";
const TRANSITION_SET = new Set(TRANSITION_OUTCOMES);
const FANOUT_TARGET_SUCCESS_OUTCOMES = /* @__PURE__ */ new Set(["ok", "approved", "findings"]);
const MERGE_PICK_SUCCESS_OUTCOMES = /* @__PURE__ */ new Set(["ok", "approved", "findings"]);
const MERGE_CHECKPOINT_ROLES = /* @__PURE__ */ new Set(["review", "recheck", "securityReview"]);
const MAX_SYMLINK_HOPS = 40;
const CASE_INSENSITIVE_FS = process.platform === "darwin" || process.platform === "win32";
class WorkerLimiter {
  limit;
  active = 0;
  peak = 0;
  waiters = [];
  constructor(limit) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new FlowValidationError("maxWorkers must be a positive integer");
    }
    this.limit = limit;
  }
  get inFlight() {
    return this.active;
  }
  get peakActive() {
    return this.peak;
  }
  async acquire() {
    if (this.active < this.limit && this.waiters.length === 0) {
      this.active++;
    } else {
      await new Promise((resolveWait) => {
        this.waiters.push(resolveWait);
      });
    }
    if (this.active > this.peak) this.peak = this.active;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        next();
      } else {
        this.active--;
      }
    };
  }
}
const STEP_PENDING = /* @__PURE__ */ Symbol("cedarloom.flow.stepPending");
function assertStepOutcome(stepId, raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new FlowValidationError(`step ${stepId}: handler must return an outcome object`);
  }
  const rec = raw;
  const outcome = rec["outcome"];
  if (typeof outcome !== "string" || !TRANSITION_SET.has(outcome)) {
    throw new FlowValidationError(`step ${stepId}: invalid transition outcome ${String(outcome)}`);
  }
  return { outcome, output: rec["output"] };
}
function assertMergeOutcome(stepId, raw) {
  const base = assertStepOutcome(stepId, raw);
  const selectedIndex = raw["selectedIndex"];
  if (selectedIndex !== void 0 && typeof selectedIndex !== "number") {
    throw new FlowValidationError(`step ${stepId}: selectedIndex must be an integer`);
  }
  return { ...base, ...selectedIndex !== void 0 ? { selectedIndex } : {} };
}
function checkMerge(step, results, raw) {
  const res = assertMergeOutcome(step.id, raw);
  if (step.strategy === "combine") {
    if (res.selectedIndex !== void 0) {
      throw new FlowValidationError(`step ${step.id}: combine merge must not set selectedIndex`);
    }
    return res;
  }
  const requiresWinner = MERGE_PICK_SUCCESS_OUTCOMES.has(res.outcome);
  if (requiresWinner && res.selectedIndex === void 0) {
    throw new FlowValidationError(`step ${step.id}: pick merge must return a selectedIndex on ${res.outcome}`);
  }
  if (res.selectedIndex !== void 0) {
    if (!Number.isSafeInteger(res.selectedIndex) || res.selectedIndex < 0 || res.selectedIndex >= results.length) {
      throw new FlowValidationError(`step ${step.id}: selectedIndex ${String(res.selectedIndex)} out of range 0..${results.length - 1}`);
    }
    if (requiresWinner && results[res.selectedIndex].status !== "ok") {
      throw new FlowValidationError(`step ${step.id}: pick merge cannot select failed target ${res.selectedIndex}`);
    }
  }
  return res;
}
function splitPathSegments(p) {
  const parsed = parse(p);
  const rest = p.slice(parsed.root.length);
  const segments = rest.split(/[\\/]+/).filter((s) => s.length > 0);
  return { root: parsed.root, segments };
}
function canonicalWorkspacePath(raw, stepId, index) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new FlowValidationError(`step ${stepId}: fanOut target ${index} workspace must be a non-empty path`);
  }
  let curRoot;
  let resolvedSegs;
  const queue = [];
  if (isAbsolute(raw)) {
    const { root, segments } = splitPathSegments(raw);
    curRoot = root;
    resolvedSegs = [];
    queue.push(...segments);
  } else {
    const cwd = realpathSync.native(process.cwd());
    const { root, segments: cwdSegs } = splitPathSegments(cwd);
    const { segments: relSegs } = splitPathSegments(raw);
    curRoot = root;
    resolvedSegs = [...cwdSegs];
    queue.push(...relSegs);
  }
  let hops = 0;
  let missingPrefix = false;
  while (queue.length > 0) {
    const seg = queue.shift();
    if (seg === ".") continue;
    if (seg === "..") {
      if (resolvedSegs.length > 0) resolvedSegs.pop();
      if (missingPrefix) {
        const parentPath = resolvedSegs.length > 0 ? join(curRoot, ...resolvedSegs) : curRoot;
        try {
          lstatSync(parentPath);
          missingPrefix = false;
        } catch {
        }
      }
      continue;
    }
    resolvedSegs.push(seg);
    if (missingPrefix) continue;
    const candidate = join(curRoot, ...resolvedSegs);
    try {
      const st = lstatSync(candidate);
      if (st.isSymbolicLink()) {
        hops++;
        if (hops > MAX_SYMLINK_HOPS) {
          throw new FlowValidationError(`step ${stepId}: fanOut target ${index} workspace symlink loop`);
        }
        const linkTarget = readlinkSync(candidate);
        if (isAbsolute(linkTarget)) {
          const { root: root2, segments: segments2 } = splitPathSegments(linkTarget);
          curRoot = root2;
          resolvedSegs = [];
          queue.unshift(...segments2);
        } else {
          resolvedSegs.pop();
          const { segments: segments2 } = splitPathSegments(linkTarget);
          queue.unshift(...segments2);
        }
        continue;
      }
      const nativePath = realpathSync.native(candidate);
      const { root, segments } = splitPathSegments(nativePath);
      curRoot = root;
      resolvedSegs = segments;
    } catch (e) {
      if (e instanceof FlowValidationError) throw e;
      const code = e.code;
      if (code === "ELOOP") {
        throw new FlowValidationError(`step ${stepId}: fanOut target ${index} workspace symlink loop`);
      }
      if (code === "ENOENT" || code === "ENOTDIR") {
        missingPrefix = true;
        continue;
      }
      throw e;
    }
  }
  return resolvedSegs.length > 0 ? join(curRoot, ...resolvedSegs) : curRoot;
}
function workspaceComparisonKey(canonicalPath) {
  if (process.platform === "darwin") return canonicalPath.normalize("NFD").toLowerCase();
  if (CASE_INSENSITIVE_FS) return canonicalPath.toLowerCase();
  return canonicalPath;
}
function pathsOverlap(a, b) {
  const ka = workspaceComparisonKey(a);
  const kb = workspaceComparisonKey(b);
  if (ka === kb) return true;
  const aPrefix = ka.endsWith(sep) ? ka : `${ka}${sep}`;
  const bPrefix = kb.endsWith(sep) ? kb : `${kb}${sep}`;
  return ka.startsWith(bPrefix) || kb.startsWith(aPrefix);
}
function defaultCreateWorkspace(step, index, root) {
  const base = root ?? tmpdir();
  const dir = mkdtempSync(join(base, `cedarloom-fanout-${step.id}-${index}-`));
  return realpathSync.native(dir);
}
class RecordError extends Error {
}
const fatal = (e) => e instanceof FlowValidationError || e instanceof FlowAccessError || e instanceof RecordError;
const placeKey = (at) => JSON.stringify([at.branchPath, at.step, at.target ?? null]);
async function record(walk, step) {
  if (!walk.onComplete) return;
  try {
    await walk.onComplete(step);
  } catch (e) {
    throw new RecordError(`step ${step.step}: cannot record its end: ${e instanceof Error ? e.message : String(e)}`);
  }
}
function reach(walk, at) {
  const key = placeKey(at);
  const occurrence = (walk.reached.get(key) ?? 0) + 1;
  walk.reached.set(key, occurrence);
  return { occurrence, replayed: walk.replay.get(key)?.[occurrence - 1] };
}
async function answer(walk, at, replayed, call, check) {
  if (replayed) {
    if ("error" in replayed) throw new Error(replayed.error);
    return check(replayed);
  }
  let raw;
  try {
    raw = await call();
  } catch (e) {
    if (!fatal(e)) await record(walk, { ...at, error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
  if (raw === STEP_PENDING) {
    if (!walk.resumable) throw new FlowValidationError(`step ${at.step}: a handler may answer STEP_PENDING only under advanceFlow`);
    walk.waiting.push(at);
    return null;
  }
  const res = check(raw);
  await record(walk, { ...at, outcome: res.outcome, output: res.output, ..."selectedIndex" in res && res.selectedIndex !== void 0 ? { selectedIndex: res.selectedIndex } : {} });
  return res;
}
async function runGraph(graph, branchId, branchPath, holdSlot, walk) {
  const { limiter, resources, opts } = walk;
  const byId = new Map(graph.steps.map((s) => [s.id, s]));
  const fanOutByStep = /* @__PURE__ */ new Map();
  const stepsExecuted = [];
  const trace = [];
  const outputs = /* @__PURE__ */ new Map();
  let releaseHeld = holdSlot ? await limiter.acquire() : null;
  const releaseIfHeld = () => {
    if (releaseHeld) {
      const fn = releaseHeld;
      releaseHeld = null;
      fn();
    }
  };
  const reacquireIfNeeded = async () => {
    if (holdSlot && !releaseHeld) {
      releaseHeld = await limiter.acquire();
    }
  };
  try {
    let cur = byId.get(graph.entry);
    if (!cur) throw new FlowValidationError(`unknown entry step: ${graph.entry}`);
    for (; ; ) {
      if (cur.kind !== "end" && cur.role === "fix" && resources.fixRoundsLeft-- <= 0) {
        trace.push({ stepId: cur.id, kind: cur.kind, outcome: "escalated" });
        return { terminalStepId: cur.id, terminalOutcome: "escalated", stepsExecuted, trace, outputs };
      }
      stepsExecuted.push(cur.id);
      if (cur.kind === "end") {
        trace.push({ stepId: cur.id, kind: "end", outcome: cur.outcome });
        return {
          terminalStepId: cur.id,
          terminalOutcome: cur.outcome,
          stepsExecuted,
          trace,
          outputs
        };
      }
      let outcome;
      if (cur.kind === "parallel") {
        releaseIfHeld();
        const branches = await runParallelBranches(cur, branchPath, walk);
        if (branches === null) return null;
        const allOk = branches.every((b) => b.status === "ok");
        outcome = allOk ? "ok" : "fail";
        outputs.set(cur.id, branches);
        trace.push({ stepId: cur.id, kind: "parallel", outcome, branches });
        await reacquireIfNeeded();
      } else if (cur.kind === "fanOut") {
        releaseIfHeld();
        const fanOutResults = await runFanOutTargets(cur, branchId, branchPath, walk);
        if (fanOutResults === null) return null;
        fanOutByStep.set(cur.id, { step: cur, results: fanOutResults });
        const anySucceeded = fanOutResults.some((r) => r.status === "ok");
        outcome = anySucceeded ? "ok" : "fail";
        outputs.set(cur.id, fanOutResults);
        trace.push({ stepId: cur.id, kind: "fanOut", outcome, fanOutResults });
        await reacquireIfNeeded();
      } else if (cur.kind === "merge") {
        const runMerge = opts.runMerge;
        if (!runMerge) {
          throw new FlowValidationError(`step ${cur.id}: runMerge handler is required to execute merge steps`);
        }
        const entry = fanOutByStep.get(cur.from);
        if (!entry) {
          throw new FlowValidationError(`step ${cur.id}: missing fanOut results for ${cur.from}`);
        }
        if (cur.role !== void 0 && MERGE_CHECKPOINT_ROLES.has(cur.role) && !entry.results.some((r) => r.status === "ok")) {
          throw new FlowValidationError(`step ${cur.id}: checkpoint merge requires at least one successful target from ${cur.from}`);
        }
        const step = cur;
        const at = { step: step.id, branchPath: [...branchPath] };
        const { occurrence, replayed } = reach(walk, at);
        const res = await answer(walk, at, replayed, async () => {
          const releaseMerge = holdSlot ? null : await limiter.acquire();
          try {
            return await runMerge({ step, branchPath, occurrence, fromStep: entry.step, strategy: step.strategy, results: entry.results, writeAccess: step.writeAccess });
          } finally {
            if (releaseMerge) releaseMerge();
          }
        }, (raw) => checkMerge(step, entry.results, raw));
        if (res === null) return null;
        outcome = res.outcome;
        outputs.set(cur.id, res.output);
        trace.push({
          stepId: cur.id,
          kind: "merge",
          outcome,
          output: res.output,
          ...res.selectedIndex !== void 0 ? { selectedIndex: res.selectedIndex } : {}
        });
      } else {
        const step = cur;
        const at = { step: step.id, branchPath: [...branchPath] };
        const { occurrence, replayed } = reach(walk, at);
        const res = await answer(walk, at, replayed, async () => {
          const releaseLeaf = holdSlot || !isAgentStep(step) ? null : await limiter.acquire();
          try {
            return await opts.runStep({ step, branchId, branchPath, occurrence, writeAccess: step.writeAccess });
          } finally {
            if (releaseLeaf) releaseLeaf();
          }
        }, (raw) => assertStepOutcome(step.id, raw));
        if (res === null) return null;
        outcome = res.outcome;
        outputs.set(cur.id, res.output);
        trace.push({ stepId: cur.id, kind: cur.kind, outcome, output: res.output });
      }
      cur = nextStep({ steps: [...graph.steps] }, cur.id, outcome);
    }
  } finally {
    releaseIfHeld();
  }
}
async function runParallelBranches(step, branchPath, walk) {
  const settled = await Promise.allSettled(
    step.branches.map(async (branch) => {
      const out = await runGraph(branch, branch.id, [...branchPath, `${step.id}:${branch.id}`], true, walk);
      if (out === null) return null;
      const ok = BRANCH_SUCCESS_OUTCOMES.has(out.terminalOutcome);
      return {
        branchId: branch.id,
        status: ok ? "ok" : "fail",
        terminalStepId: out.terminalStepId,
        terminalOutcome: out.terminalOutcome,
        stepsExecuted: out.stepsExecuted
      };
    })
  );
  for (const entry of settled) {
    if (entry.status === "rejected" && fatal(entry.reason)) {
      throw entry.reason;
    }
  }
  if (settled.some((entry) => entry.status === "fulfilled" && entry.value === null)) return null;
  return settled.map((entry, idx) => {
    const branch = step.branches[idx];
    if (entry.status === "fulfilled") return entry.value;
    return {
      branchId: branch.id,
      status: "fail",
      terminalStepId: null,
      terminalOutcome: null,
      stepsExecuted: [],
      error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason)
    };
  });
}
async function runFanOutTargets(step, branchId, branchPath, walk) {
  const { opts, limiter, resources } = walk;
  if (!opts.runFanOutTarget) {
    throw new FlowValidationError(`step ${step.id}: runFanOutTarget handler is required to execute fanOut steps`);
  }
  if (walk.resumable && !opts.createWorkspace) {
    throw new FlowValidationError(`step ${step.id}: advanceFlow needs createWorkspace to execute fanOut steps`);
  }
  const runTarget = opts.runFanOutTarget;
  const reached = step.targets.map((_, index) => {
    const at = { step: step.id, branchPath: [...branchPath], target: index };
    return { at, ...reach(walk, at) };
  });
  const workspaces = [];
  for (let i = 0; i < step.targets.length; i++) {
    const target = step.targets[i];
    let ws;
    const isCustom = opts.createWorkspace !== void 0;
    if (opts.createWorkspace) {
      ws = await opts.createWorkspace(step, target, i, branchId, reached[i].occurrence);
    } else {
      ws = defaultCreateWorkspace(step, i, opts.workspaceRoot);
    }
    const canonical = canonicalWorkspacePath(ws, step.id, i);
    for (const existing of resources.usedWorkspaces) {
      if (pathsOverlap(canonical, existing)) {
        if (!isCustom) {
          try {
            rmSync(canonical, { recursive: true, force: true });
          } catch {
          }
        }
        throw new FlowValidationError(`step ${step.id}: fanOut target ${i} must run in its own isolated workspace`);
      }
    }
    resources.usedWorkspaces.add(canonical);
    if (isCustom) resources.customWorkspaces.push(ws);
    else resources.createdWorkspaces.push(canonical);
    workspaces.push(canonical);
  }
  const settled = await Promise.allSettled(
    step.targets.map(async (target, index) => {
      const workspace = workspaces[index];
      const { at, occurrence, replayed } = reached[index];
      const res = await answer(walk, at, replayed, async () => {
        const release = await limiter.acquire();
        try {
          return await runTarget({ step, branchId, branchPath, occurrence, target, index, workspace, writeAccess: step.writeAccess });
        } finally {
          release();
        }
      }, (raw) => assertStepOutcome(step.id, raw));
      if (res === null) return null;
      const ok = FANOUT_TARGET_SUCCESS_OUTCOMES.has(res.outcome);
      return {
        index,
        agent: target.agent,
        model: target.model,
        ...target.effort !== void 0 ? { effort: target.effort } : {},
        workspace,
        status: ok ? "ok" : "fail",
        outcome: res.outcome,
        output: res.output
      };
    })
  );
  for (const entry of settled) {
    if (entry.status === "rejected" && fatal(entry.reason)) {
      throw entry.reason;
    }
  }
  if (settled.some((entry) => entry.status === "fulfilled" && entry.value === null)) return null;
  return settled.map((entry, index) => {
    const target = step.targets[index];
    const workspace = workspaces[index];
    if (entry.status === "fulfilled") return entry.value;
    return {
      index,
      agent: target.agent,
      model: target.model,
      ...target.effort !== void 0 ? { effort: target.effort } : {},
      workspace,
      status: "fail",
      outcome: "fail",
      error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason)
    };
  });
}
function limiterOf(opts) {
  if (opts.limiter !== void 0 && opts.maxWorkers !== void 0) {
    throw new FlowValidationError("specify either limiter or maxWorkers, not both");
  }
  return opts.limiter ?? new WorkerLimiter(opts.maxWorkers ?? 16);
}
const freshResources = (fixRounds) => ({ fixRoundsLeft: fixRounds, usedWorkspaces: /* @__PURE__ */ new Set(), createdWorkspaces: [], customWorkspaces: [] });
async function cleanup(resources, cleanupWorkspace) {
  for (const ws of resources.createdWorkspaces) {
    try {
      rmSync(ws, { recursive: true, force: true });
    } catch {
    }
  }
  if (cleanupWorkspace) {
    await Promise.allSettled(resources.customWorkspaces.map(async (ws) => cleanupWorkspace(ws)));
  }
}
async function executeFlow(rawTemplate, opts) {
  const limiter = limiterOf(opts);
  const template = templateAt(validateFlowTemplate(rawTemplate, opts.validate), opts.validate?.risk, opts.validate?.baseFloor);
  const resources = freshResources(effectiveGateFor(template, opts.validate?.risk ?? "critical", opts.validate?.baseFloor ?? FLOW).fixRounds);
  const walk = { opts, limiter, resources, resumable: false, replay: /* @__PURE__ */ new Map(), reached: /* @__PURE__ */ new Map(), waiting: [] };
  try {
    const out = await runGraph(template, null, [], false, walk);
    return { templateId: template.id, terminalStepId: out.terminalStepId, terminalOutcome: out.terminalOutcome, stepsExecuted: out.stepsExecuted, trace: out.trace, outputs: out.outputs, limiter };
  } finally {
    await cleanup(resources, opts.cleanupWorkspace);
  }
}
async function advanceFlow(plan, opts) {
  const limiter = limiterOf(opts);
  const replay = /* @__PURE__ */ new Map();
  for (const step of opts.completed ?? []) {
    const key = placeKey(step);
    replay.set(key, [...replay.get(key) ?? [], step]);
  }
  const resources = freshResources(plan.gate.fixRounds);
  const walk = { opts, limiter, resources, resumable: true, replay, reached: /* @__PURE__ */ new Map(), waiting: [], onComplete: opts.onComplete };
  const out = await runGraph({ entry: opts.entry ?? plan.entry, steps: plan.steps }, null, [], false, walk);
  for (const [key, steps] of replay) {
    if (steps.length > (walk.reached.get(key) ?? 0)) throw new FlowValidationError(`advanceFlow: a completed step the run of ${plan.template} does not reach: ${key}`);
  }
  if (out === null) return { status: "waiting", waitingSteps: walk.waiting };
  await cleanup(resources, opts.cleanupWorkspace);
  return { status: "done", templateId: plan.template, terminalStepId: out.terminalStepId, terminalOutcome: out.terminalOutcome, stepsExecuted: out.stepsExecuted, trace: out.trace, outputs: out.outputs, limiter };
}
export {
  STEP_PENDING,
  WorkerLimiter,
  advanceFlow,
  executeFlow
};
