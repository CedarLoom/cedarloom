import { AGENTS, CODEX_EFFORTS, EFFORTS, rank, workerOf } from "../providers/agent/contract.mjs";
import { escaped } from "./policy.mjs";
import { isAgentStep } from "./flow.mjs";
const GRADE_ORDER = ["fast", "standard", "frontier"];
const OVERRIDE_STEPS = ["build", "review", "verify"];
const REVIEWS = /* @__PURE__ */ new Set(["review", "recheck", "securityReview"]);
const overrideStep = (step) => {
  const role = step.modelRole ?? (step.role === "recheck" ? "verify" : REVIEWS.has(step.role ?? "") ? "review" : "build");
  return role === "build" || role === "review" || role === "verify" ? role : null;
};
function overrideSteps(plan) {
  const found = /* @__PURE__ */ new Set();
  const walk = (steps) => {
    for (const s of steps) {
      if (s.kind === "parallel") s.branches.forEach((b) => walk(b.steps));
      else if ((isAgentStep(s) || s.kind === "merge") && !(s.agent !== void 0 && s.model !== void 0)) {
        const role = overrideStep(s);
        if (role) found.add(role);
      }
    }
  };
  walk(plan.steps);
  return OVERRIDE_STEPS.filter((s) => found.has(s));
}
const KINDS = ["model", "effort", "vendor"];
const OVERRIDE_SOURCES = ["label", "cli", "app", "trigger"];
const EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"];
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const isGrade = (v) => GRADE_ORDER.includes(v);
const isAgent = (v) => AGENTS.includes(v);
const isStep = (v) => OVERRIDE_STEPS.includes(v);
function targetOf(text) {
  const t = text.trim();
  if (isGrade(t.toLowerCase())) return { grade: t.toLowerCase() };
  if (isAgent(t.toLowerCase())) return { agent: t.toLowerCase() };
  const slash = t.indexOf("/");
  const head = slash > 0 ? t.slice(0, slash).toLowerCase() : "";
  if (isAgent(head)) return MODEL.test(t.slice(slash + 1)) ? { agent: head, model: t.slice(slash + 1) } : `${t} names no model after ${head}/`;
  return MODEL.test(t) ? { model: t } : `${t} is no grade (${GRADE_ORDER.join(", ")}), agent (${AGENTS.join(", ")}), model or agent/model`;
}
const EFFORT_NAMES = EFFORT_ORDER.slice(1);
const effortOf = (text) => EFFORT_NAMES.includes(text.trim().toLowerCase()) ? text.trim().toLowerCase() : null;
function picksOf(texts) {
  const asked = {}, problems = [];
  const seen = /* @__PURE__ */ new Map();
  const dropped = /* @__PURE__ */ new Set();
  const parsed = [];
  for (const { kind, value, what } of texts) {
    const at = value.indexOf(":");
    const first = at > 0 ? value.slice(0, at).toLowerCase() : "";
    const scope = isStep(first) ? first : "task";
    const rest = scope === "task" ? value : value.slice(at + 1);
    const field = kind;
    let pick;
    if (kind === "model") pick = targetOf(rest);
    else if (kind === "vendor") pick = isAgent(rest.trim().toLowerCase()) ? { vendor: rest.trim().toLowerCase() } : `${rest} is no vendor (${AGENTS.join(", ")})`;
    else {
      const e = effortOf(rest);
      pick = e === null ? `${rest} is no effort (${EFFORT_NAMES.join(", ")})` : { effort: e };
    }
    if (typeof pick === "string") {
      problems.push({ what, why: pick });
      continue;
    }
    const key = `${scope} ${field}`;
    const other = seen.get(key);
    if (other !== void 0) {
      dropped.add(key);
      problems.push({ what, why: `conflicts with ${other}` });
      continue;
    }
    seen.set(key, what);
    parsed.push({ scope, field, pick, what });
  }
  for (const p of parsed) {
    if (dropped.has(`${p.scope} ${p.field}`)) {
      problems.push({ what: p.what, why: "conflicts with another of the same scope" });
      continue;
    }
    asked[p.scope] = { ...asked[p.scope], ...p.pick };
  }
  return { asked, problems };
}
const shownLabel = (name) => escaped(name).slice(0, 100);
const shownIgnored = ({ what, why }) => ({ what: escaped(what).slice(0, 300), why: escaped(why).slice(0, 300) });
function labelSources(labels, prefixes, added, trusted, ran) {
  const kindOf = (name) => KINDS.filter((k) => name.toLowerCase().startsWith(`${prefixes[k].toLowerCase()}:`)).sort((a, b) => prefixes[b].length - prefixes[a].length)[0] ?? null;
  const ignored = [];
  const counted = [];
  for (const name of labels) {
    const kind = kindOf(name);
    if (!kind) continue;
    const what = shownLabel(name);
    const last = added.filter((e) => e.label.toLowerCase() === name.toLowerCase()).at(-1);
    if (!last) {
      ignored.push({ what, why: "its addition is not in the label history read" });
      continue;
    }
    if (Date.parse(last.labelUpdatedAt) > Date.parse(last.at)) {
      ignored.push({ what, why: "the label was changed after its addition, as a rename to it would" });
      continue;
    }
    if (last.actor === null || !trusted(last.actor)) {
      ignored.push({ what, why: `added by ${shownLabel(last.actor ?? "no actor")}, who has no write access` });
      continue;
    }
    if (ran(last.at)) {
      ignored.push({ what, why: "added while a job of its task ran, as a worker could have" });
      continue;
    }
    counted.push({ kind, value: name.slice(prefixes[kind].length + 1), what, by: last.actor });
  }
  const { problems } = picksOf(counted);
  const sources = counted.filter((t) => !problems.some((p) => p.what === t.what)).map((t) => ({ from: "label", by: t.by, asked: picksOf([t]).asked, text: [t.what] }));
  return { sources, ignored: [...ignored, ...problems].map(shownIgnored) };
}
function storedSources(texts, from = "cli") {
  const parsed = texts.map((t) => ({ kind: t.slice(0, t.indexOf(":")).toLowerCase(), value: t.slice(t.indexOf(":") + 1), what: shownLabel(t) }));
  const kinded = parsed.filter((t) => KINDS.includes(t.kind) && t.value !== "");
  const bad = parsed.filter((t) => !kinded.includes(t)).map((t) => ({ what: t.what, why: "not model:<value>, effort:<value> or vendor:<value>" }));
  const all = [...bad, ...picksOf(kinded).problems];
  if (all.length || !texts.length) return { problems: all.length ? all : [{ what: "", why: "no override given" }] };
  return kinded.map((t) => ({ from, asked: picksOf([t]).asked, text: [t.what] }));
}
const gradeModels = ({ agents, grades }) => Object.fromEntries(agents.map((a) => [a, Object.fromEntries(Object.entries(grades[a] ?? {}).map(([g, rows]) => [g, [rows].flat().map((r) => r?.model ?? "")]))]));
const rowsOf = (table, agent, grade) => {
  if (agent === "opencode") return [];
  const row = table[agent]?.[grade];
  return (row === void 0 ? [] : Array.isArray(row) ? row : [row]).map((r) => ({ agent, model: r.model, ...r.effort === void 0 ? {} : { effort: r.effort } }));
};
const gradeIndex = (table, c) => GRADE_ORDER.reduce((best, g, i) => rowsOf(table, c.agent, g).some((r) => r.model.toLowerCase() === c.model.toLowerCase()) ? i : best, -1);
const effortIndex = (c) => EFFORT_ORDER.indexOf(c.effort ?? "");
const takesEffort = (agent) => agent === "claude" || agent === "codex";
const effortOn = (agent, effort) => (agent === "claude" ? EFFORTS : agent === "codex" ? CODEX_EFFORTS : []).includes(effort);
const fits = (agent, model) => {
  try {
    workerOf({ agent, model });
    return true;
  } catch {
    return false;
  }
};
function resolvePick(pick, base, { agents, grades }) {
  if (pick.agent !== void 0 && !agents.includes(pick.agent)) return `${pick.agent} is not among the agents of the user config (${agents.join(", ")})`;
  const on = pick.agent === void 0 ? agents : [pick.agent];
  let found;
  if (pick.grade !== void 0) found = on.flatMap((a) => rowsOf(grades, a, pick.grade));
  else if (pick.model !== void 0) {
    const model = pick.model.toLowerCase();
    const same = (c) => on.includes(c.agent) && c.model.toLowerCase() === model;
    const listed = on.flatMap((a) => GRADE_ORDER.flatMap((g) => rowsOf(grades, a, g))).filter(same);
    const own = base.find(same);
    found = listed.length ? [listed.at(-1)] : own ? [own] : pick.agent !== void 0 ? [{ agent: pick.agent, model: pick.model }] : [];
    if (!found.length) return `${pick.model} is in no grade row of ${on.join(", ")}: name it as agent/model`;
    const serves = pick.agent === void 0 || listed.length || own || fits(pick.agent, pick.model) && !agents.some((a) => a !== pick.agent && GRADE_ORDER.some((g) => rowsOf(grades, a, g).some((r) => r.model.toLowerCase() === model)));
    if (!serves) return `${pick.agent} does not serve ${pick.model}`;
    found = found.map((c) => c.effort !== void 0 || !takesEffort(c.agent) ? c : { ...c, effort: base.find((b) => b.agent === c.agent)?.effort ?? (c.agent === "claude" ? "high" : "medium") });
  } else if (pick.agent !== void 0) {
    const there = base.filter((c) => c.agent === pick.agent);
    const known = Math.max(-1, ...base.map((c) => gradeIndex(grades, c)));
    const level = GRADE_ORDER[known < 0 ? 1 : known];
    found = there.length ? there : rowsOf(grades, pick.agent, level);
  } else found = base;
  if (!found.length) return pick.agent !== void 0 && pick.grade !== void 0 ? `${pick.agent} has no ${pick.grade} model` : `${[pick.agent, pick.grade].filter(Boolean).join(" ")} names no candidate in the grade table`;
  const effort = pick.effort;
  if (effort === void 0) return found;
  const kept = found.flatMap((c) => !takesEffort(c.agent) ? [c] : effortOn(c.agent, effort) ? [{ ...c, effort }] : []);
  return kept.length ? kept : `effort ${effort} is not one ${[...new Set(found.map((c) => c.agent))].join(" or ")} takes`;
}
function belowFloor(candidates, base, grades) {
  const claude = base.filter((c) => c.agent === "claude");
  const topRank = Math.max(...claude.map((c) => rank(c)));
  const topGrade = Math.max(-1, ...base.map((c) => gradeIndex(grades, c)));
  const top = base.filter((c) => gradeIndex(grades, c) === topGrade);
  const topEffort = Math.max(-1, ...top.map(effortIndex));
  const shown = (c) => [c.agent, c.model, c.effort].filter(Boolean).join(" ");
  for (const c of candidates) {
    if (c.agent === "claude" && claude.length) {
      if (rank(c) < topRank) return `${shown(c)} ranks below ${shown(claude.find((b) => rank(b) === topRank))}`;
      continue;
    }
    const g = gradeIndex(grades, c);
    if (g < 0) return `${shown(c)} is in no grade row, so its level is not known`;
    if (g < topGrade || g === topGrade && c.effort !== void 0 && effortIndex(c) < topEffort) return `${shown(c)} ranks below ${shown(top.find((b) => effortIndex(b) === topEffort) ?? top[0])}`;
  }
  return null;
}
const floored = (step, risk) => risk === "critical" || step !== "build";
function classModels(models, risk) {
  const { levels } = models;
  const build = levels?.build[risk].candidates ?? models.build.candidates;
  const reviewers = (levels?.review[risk] ?? models.review).flatMap((r) => "command" in r ? [] : r.candidates);
  const review = reviewers.length ? reviewers : build;
  const verify = levels?.verify[risk].candidates ?? [];
  return { bases: { build, review, verify }, floors: { build, review, verify: [...verify, ...review] } };
}
function overrideBelow(step, candidates, floors, risk, grades) {
  const floor = floors[step];
  const below = floored(step, risk) && floor.length ? belowFloor(candidates, floor, grades) : null;
  return below === null ? null : `${below}, the floor of ${step} at ${risk}`;
}
const targetPart = ({ agent, model, grade }) => ({ ...agent === void 0 ? {} : { agent }, ...model === void 0 ? {} : { model }, ...grade === void 0 ? {} : { grade } });
const hasTarget = (p) => Object.keys(targetPart(p)).length > 0;
function resolveRunModels(sources, bases, risk, cfg, floors = bases, steps = OVERRIDE_STEPS) {
  const fields = /* @__PURE__ */ new Map();
  for (const source of sources) for (const [scope, pick] of Object.entries(source.asked)) {
    if (hasTarget(pick)) fields.set(`${scope} target`, { pick: targetPart(pick), source, what: source.text });
    if (pick.effort !== void 0) fields.set(`${scope} effort`, { pick: { effort: pick.effort }, source, what: source.text });
    if (pick.vendor !== void 0) fields.set(`${scope} vendor`, { pick: { vendor: pick.vendor }, source, what: source.text });
  }
  const out = {};
  const ignored = [];
  for (const step of steps) {
    const target = fields.get(`${step} target`) ?? fields.get("task target");
    const effort = fields.get(`${step} effort`) ?? fields.get("task effort");
    const vendor = fields.get(`${step} vendor`) ?? fields.get("task vendor");
    const source = (target ?? effort ?? vendor)?.source;
    if (!source) continue;
    const pick = { ...target?.pick, ...effort?.pick };
    const asked = [.../* @__PURE__ */ new Set([...target?.what ?? [], ...effort?.what ?? [], ...vendor?.what ?? []])];
    const what = `${step}: ${asked.join(", ")}`;
    if (vendor?.pick.vendor !== void 0) {
      if (pick.agent !== void 0 && pick.agent !== vendor.pick.vendor) {
        ignored.push({ what, why: `vendor ${vendor.pick.vendor} and target ${pick.agent} name two vendors` });
        continue;
      }
      pick.agent = vendor.pick.vendor;
    }
    const base = bases[step];
    const resolved = resolvePick(pick, base, cfg);
    if (typeof resolved === "string") {
      ignored.push({ what, why: resolved });
      continue;
    }
    const floor = floors[step];
    const below = floored(step, risk) && floor.length ? belowFloor(resolved, floor, cfg.grades) : null;
    if (below) {
      ignored.push({ what, why: `${below}, the floor of ${step} at ${risk}` });
      continue;
    }
    out[step] = { candidates: resolved, from: source.from, ...source.by === void 0 ? {} : { by: source.by }, asked };
  }
  if (ignored.length) out.ignored = ignored.map(shownIgnored);
  return out;
}
export {
  KINDS,
  OVERRIDE_SOURCES,
  OVERRIDE_STEPS,
  REVIEWS,
  classModels,
  gradeModels,
  labelSources,
  overrideBelow,
  overrideStep,
  overrideSteps,
  resolveRunModels,
  shownIgnored,
  storedSources
};
