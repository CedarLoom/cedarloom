// Usage: node agents.mjs <agent>... (the selected agents: claude, codex, antigravity, opencode, copilot)
// Prints the agents on this machine (version, accounts provider, room now) and the model roles setup proposes in each mode, then, after
// "balanced:" and "strict:", the keys to write into the user config as JSON: the roles it already sets and those that changed.
// Balanced names each role by its grade, whose rows run on each proposed agent; strict names each role by a candidate list that gains the
// grade's rows on each proposed agent it lacks. The proposed agents are Claude, where selected, and each other selected agent whose model
// list reads and holds every model of its grade rows; OpenCode and Copilot CLI have no list, so setup proposes roles on them only where the
// user config's agents names them or no other agent is proposed. Where none of these leaves an agent, the selected agents installed here are
// proposed, unchecked. Accounts are counted, never named.
// A user config the loader refuses: the agents, then its errors, and exit 1.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { escaped } from "@cedarloom/shared/child";
import { program } from "@cedarloom/shared/git";
import { AGENTS, HOSTS } from "@cedarloom/hosts/registry";
import { agent } from "@cedarloom/hosts/agent/contract";
import { byLine, counted } from "@cedarloom/config/account-usage";
import { accountsMap, GRADES, listedModels, resolveConfig, withEffort } from "@cedarloom/config/config";
import { readAccounts } from "@cedarloom/config/provider-reads";
import { help } from "@cedarloom/shared/help";
import { RISKS } from "@cedarloom/shared/ranks";
const MONITOR_ROLES = ["judge", "improve", "analyze", "triage"];
const hostOf = (name) => HOSTS[name];
const openModels = (name) => hostOf(name).grade === "openModels";
const described = (c) => [c.agent, c.model, c.effort].filter(Boolean).join(" ");
const plain = ({ agent: agent2, model, effort }) => effort === void 0 ? { agent: agent2, model } : { agent: agent2, model, effort };
const isGrade = (v) => GRADES.includes(v) || typeof v === "object" && v !== null && !Array.isArray(v) && "grade" in v;
const gradeName = (v) => typeof v === "string" ? v : v.grade;
const startEffort = (v) => typeof v === "string" ? void 0 : [v.effort].flat()[0];
const rows = (agent2, grade, table) => {
  const found = table[agent2]?.[grade];
  return (Array.isArray(found) ? found : found ? [found] : []).map((r) => plain({ ...r, agent: agent2 }));
};
const byClass = (v) => typeof v === "object" && v !== null && "critical" in v;
const everyClass = (of) => {
  const each = RISKS.map((risk) => [risk, of(risk)]);
  return new Set(each.map(([, v]) => JSON.stringify(v))).size === 1 ? each[0][1] : Object.fromEntries(each);
};
const classesOf = (v) => byClass(v) ? [...Map.groupBy(RISKS, (risk) => JSON.stringify(v[risk])).values()].map((risks) => [`${risks.join(", ")}: `, v[risks[0]]]) : [["", v]];
function gradeOf(list, table) {
  const first = list.find((c) => hostOf(c.agent).rank && c.size === void 0);
  const rank = first && hostOf(first.agent).rank;
  return first && rank ? GRADES.find((g) => rows(first.agent, g, table).some((c) => rank(c) >= rank(first))) : void 0;
}
const balanced = (v, agents, table) => isGrade(v) || v.some((c) => !agents.includes(c.agent) || c.size !== void 0) ? v : gradeOf(v, table) ?? v;
function strict(v, agents, table) {
  const list = isGrade(v) ? [] : v;
  const grade = isGrade(v) ? gradeName(v) : gradeOf(v, table);
  const effort = isGrade(v) ? startEffort(v) : void 0;
  const found = grade ? [...list, ...agents.filter((h) => !openModels(h) && !list.some((c) => c.agent === h && c.size === void 0)).flatMap((h) => rows(h, grade, table).map((c) => effort ? withEffort(c, effort) : c))] : list;
  return found.length ? found : v;
}
function propose(current, mode, agents, table) {
  const one = (v) => mode === "balanced" ? balanced(v, agents, table) : strict(v, agents, table);
  const reviewers = (list) => list.map((r) => isGrade(r) || Array.isArray(r) ? one(r) : r).filter((r, i, all) => all.findIndex((s) => JSON.stringify(s) === JSON.stringify(r)) === i);
  const { build, review } = current;
  const monitor = Object.fromEntries(MONITOR_ROLES.flatMap((role) => {
    const v = current[role];
    return v === void 0 ? [] : [[role, one(v)]];
  }));
  return { build: everyClass((risk) => one(byClass(build) ? build[risk] : build)), review: everyClass((risk) => reviewers(byClass(review) ? review[risk] : review)), light: one(current.light), ...monitor };
}
const output = (file, args) => execFileSync(file, args, { encoding: "utf8", env: { HOME: homedir(), PATH: process.env["PATH"] ?? "" }, stdio: ["ignore", "pipe", "ignore"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true });
const version = (file) => {
  try {
    return /\d+(?:\.\d+)+/.exec(output(file, ["--version"]))?.[0] ?? "unknown";
  } catch {
    return "unknown";
  }
};
function accountsRoom(usage, lines) {
  if (usage.state === "unknown") return { accounts: "accounts not read", room: [`unknown: ${usage.why}`] };
  const total = usage.accounts.length;
  const on = counted(usage.accounts).filter((a) => !a.disabled).map((a) => ({ ...a, lines: a.lines ?? lines }));
  const under = (w, l) => byLine(w).short.every((x) => x.pct < l.fiveHour) && byLine(w).long.every((x) => x.pct < l.weekly);
  const groupsOf = (models) => Map.groupBy(Object.entries(models), ([model, w]) => w.group ?? model);
  const groups = [...new Set(on.flatMap((a) => [...groupsOf(a.models).keys()]))];
  const accounts = `${total} account${total === 1 ? "" : "s"}`;
  if (on.length && on.every((a) => !a.five && !a.seven && !a.others?.length && !Object.keys(a.models).length)) return { accounts, room: ["unknown"] };
  return { accounts, room: [
    `${on.filter((a) => under(a, a.lines)).length} of ${total} under the lines`,
    ...groups.map((group) => `${group} ${on.filter((a) => (groupsOf(a.models).get(group) ?? []).every(([, w]) => under(w, a.lines))).length} of ${total} under the line`)
  ] };
}
function verifierOf(doc, grades) {
  const folder = mkdtempSync(join(tmpdir(), "cedarloom-setup-"));
  try {
    mkdirSync(join(folder, "cedarloom"));
    writeFileSync(join(folder, "cedarloom", "cedarloom.json"), JSON.stringify({ ...doc, grades }));
    return described(resolveConfig({ project: null, env: { XDG_CONFIG_HOME: folder }, skipProject: true }).verifier);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
function main() {
  const selected = process.argv.slice(2);
  const unknown = selected.filter((a) => !AGENTS.includes(a));
  if (!selected.length || unknown.length) throw new Error(`usage: node agents.mjs <agent>..., each of ${AGENTS.join(", ")}${unknown.length ? `; unknown: ${unknown.join(", ")}` : ""}`);
  const others = [];
  const lines = ["CedarLoom setup: agents on this machine", "", ` ${"agent".padEnd(12)}${"version".padEnd(10)}${"accounts".padEnd(32)}room now`];
  const found = AGENTS.flatMap((name) => {
    const file = program(agent(name).program);
    return file ? [{ name, file }] : [];
  });
  let config;
  let refused;
  try {
    config = resolveConfig({ project: null, skipProject: true });
  } catch (e) {
    refused = e;
  }
  const usages = config ? readAccounts(found.map(({ name }) => name), accountsMap(config.accounts)) : [];
  for (const [i, { name, file }] of found.entries()) {
    const usage = usages[i];
    const { accounts, room } = config && usage ? accountsRoom(usage, config.usage.lines[name]) : { accounts: "accounts not read", room: ["unknown"] };
    const provider = config ? `${config.accounts[name].provider}, ` : "";
    room.forEach((line, n) => lines.push(n ? ` ${"".padEnd(54)}${line}` : ` ${name.padEnd(12)}${version(file).padEnd(10)}${`${provider}${accounts}`.padEnd(31)} ${line}`));
    if (agent(name).models && selected.includes(name)) others.push({ agent: name, names: listedModels(name, process.env) });
  }
  console.log(lines.map((line) => escaped(line)).join("\n"));
  lines.length = 0;
  if (!config) throw refused;
  const { models: resolved, grades } = config;
  const value = (r) => (r.grade && r.effort ? { grade: r.grade, effort: r.effort.low === r.effort.high ? r.effort.low : [r.effort.low, r.effort.high] } : r.grade) ?? [...r.candidates.map(plain), ...(r.sized ?? []).map((c) => ({ ...plain(c), size: c.size, bench: c.bench }))];
  const monitor = Object.fromEntries(MONITOR_ROLES.map((role) => [role, value(resolved[role])]));
  const current = { build: everyClass((risk) => value(resolved.levels.build[risk])), review: everyClass((risk) => resolved.levels.review[risk].map((r) => "command" in r ? { command: r.command } : value(r))), light: value(resolved.light), ...monitor };
  const unchecked = [];
  const proposable = [];
  for (const { agent: agent2, names } of others) {
    const missing = GRADES.flatMap((g) => rows(agent2, g, grades).map((c) => c.model)).filter((m) => !names?.includes(m));
    if (!names) unchecked.push([agent2, "no model list read"]);
    else if (missing.length) unchecked.push([agent2, `lists no model ${missing.join(", ")} of its grade rows; set grades.${agent2} in the user config`]);
    else proposable.push(agent2);
  }
  const agents = [...config.agents.filter((h) => agent(h).models ? proposable.includes(h) : h !== "claude" || selected.includes(h)), ...proposable.filter((h) => !config.agents.includes(h))];
  const unlisted = AGENTS.filter((a) => a !== "claude" && !agent(a).models && selected.includes(a) && program(hostOf(a).program));
  if (!agents.length) agents.push(...unlisted);
  if (!agents.length) agents.push(...AGENTS.filter((a) => selected.includes(a) && program(hostOf(a).program)));
  if (!agents.length) agents.push(...config.agents);
  const reasons = (proposed) => unchecked.filter(([a]) => agents.includes(a) === proposed).map(([a, why]) => `${a} (${why})`);
  const notProposed = reasons(false);
  for (const name of unlisted) if (!agents.includes(name)) notProposed.push(`${name} (no model list read; ${openModels(name) ? "its sessions run the open models of each grade where a model provider is configured" : "name it in agents in the user config to run its grade rows on it"})`);
  for (const h of config.agents) if (!agents.includes(h) && program(hostOf(h).program)) notProposed.push(`${h} (leaves agents: not selected, or its list does not hold its grade rows)`);
  const own = (r) => r.layer !== "default";
  const set = { build: RISKS.some((risk) => own(resolved.levels.build[risk])), review: RISKS.some((risk) => resolved.levels.review[risk].some(own)), light: own(resolved.light), ...Object.fromEntries(MONITOR_ROLES.map((role) => [role, own(resolved[role])])) };
  const changed = (models) => Object.fromEntries(Object.keys(models).filter((role) => set[role] || JSON.stringify(models[role]) !== JSON.stringify(current[role])).map((role) => [role, models[role]]));
  const modes = ["balanced", "strict"].map((mode) => {
    const models = propose(current, mode, agents, grades);
    const written = changed(models);
    const withAgents = mode === "balanced" ? agents.length > 1 || config.agents.length > 1 || agents[0] !== config.agents[0] : !config.agents.some((h) => agents.includes(h));
    return { mode, models, doc: { ...withAgents ? { agents } : {}, ...Object.keys(written).length ? { models: written } : {} } };
  });
  const shown = (v) => isGrade(v) ? [`${gradeName(v)}${typeof v === "string" ? "" : ` at ${[v.effort].flat().join(" to ")}`}: ${agents.flatMap((h) => openModels(h) ? [`${h}, the first of its ${gradeName(v)} open models a route takes`] : rows(h, gradeName(v), grades).map((c) => described(c.effort !== void 0 ? { ...c, effort: startEffort(v) ?? c.effort } : c))).join(", ")}`] : v.map((c, i) => `${i + 1} ${described(c)}`);
  for (const { mode, models, doc } of modes) {
    lines.push("", mode === "balanced" ? `Proposed roles, balanced: each role a grade, its rows on each agent; a run goes to the agent whose room resets soonest, ties in this order: ${agents.join(", ")}` : "Proposed roles, strict: each role a candidate list, first with room wins");
    const role = (name, v) => shown(v).forEach((line, i) => lines.push(` ${(i ? "" : name).padEnd(10)}${line}`));
    classesOf(models.build).forEach(([classes, v], n) => shown(v).forEach((line, i) => lines.push(` ${(n || i ? "" : "build").padEnd(10)}${i ? "".padEnd(classes.length) : classes}${line}`)));
    classesOf(models.review).forEach(([classes, list], n) => list.forEach((r, i) => {
      const head = ` ${(n || i ? "" : "review").padEnd(10)}${classes}reviewer ${i + 1}: `;
      if (!isGrade(r) && !Array.isArray(r)) lines.push(`${head}command ${r.command} (kept)`);
      else shown(r).forEach((line, j) => lines.push(`${j ? "".padEnd(head.length) : head}${line}`));
    }));
    role("light", models.light);
    for (const name of MONITOR_ROLES) {
      const v = models[name];
      if (v !== void 0) role(name, v);
    }
    lines.push(` ${"verifier".padEnd(10)}${verifierOf(doc, grades)} (derived)`);
  }
  if (reasons(true).length) lines.push("", `Proposed unchecked: ${reasons(true).join("; ")}.`);
  if (notProposed.length) lines.push("", `Not proposed: ${notProposed.join("; ")}.`);
  for (const { mode, doc } of modes) lines.push("", Object.keys(doc).length ? `${mode}:
${JSON.stringify(doc, null, 2)}` : `${mode}: unchanged`);
  console.log(lines.join("\n"));
}
if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
export {
  accountsRoom,
  propose
};
