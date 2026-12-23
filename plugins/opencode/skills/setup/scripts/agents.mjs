import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { program } from "@cedarloom/shared/git";
import { AGENTS, HOSTS } from "@cedarloom/hosts/registry";
import { agent } from "@cedarloom/hosts/agent/contract";
import { cswapRoom } from "@cedarloom/providers/accounts/registry";
import { GRADES, listedModels, resolveConfig, withEffort } from "@cedarloom/config/config";
import { help } from "@cedarloom/shared/help";
const MONITOR_ROLES = ["judge", "improve", "analyze"];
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
  return grade ? [...list, ...agents.filter((h) => !openModels(h) && !list.some((c) => c.agent === h && c.size === void 0)).flatMap((h) => rows(h, grade, table).map((c) => effort ? withEffort(c, effort) : c))] : list;
}
function propose(current, mode, agents, table) {
  const one = (v) => mode === "balanced" ? balanced(v, agents, table) : strict(v, agents, table);
  const review = current.review.map((r) => isGrade(r) || Array.isArray(r) ? one(r) : r).filter((r, i, all) => all.findIndex((s) => JSON.stringify(s) === JSON.stringify(r)) === i);
  const monitor = Object.fromEntries(MONITOR_ROLES.flatMap((role) => {
    const v = current[role];
    return v === void 0 ? [] : [[role, one(v)]];
  }));
  return { build: one(current.build), review, light: one(current.light), ...monitor };
}
const output = (file, args) => execFileSync(file, args, { encoding: "utf8", env: { HOME: homedir(), PATH: process.env["PATH"] ?? "" }, stdio: ["ignore", "pipe", "ignore"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true });
const version = (file) => {
  try {
    return /\d+(?:\.\d+)+/.exec(output(file, ["--version"]))?.[0] ?? "unknown";
  } catch {
    return "unknown";
  }
};
const SWITCHERS = { claude: "cswap", codex: "codex-auth" };
function agentRow(agent2, file) {
  const row = { agent: agent2, version: version(file), switcher: "none", room: ["unknown"] };
  const switcher = SWITCHERS[agent2];
  const found = switcher && program(switcher);
  if (!found) return row;
  if (switcher === "codex-auth") return { ...row, switcher: "codex-auth, accounts not read" };
  try {
    const { accounts, room } = cswapRoom(output(found, ["list", "--json"]), output(found, ["config", "list", "--json"]));
    return { ...row, switcher: `cswap, ${accounts} accounts`, room };
  } catch {
    return { ...row, switcher: "cswap, accounts not read" };
  }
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
  const lines = ["CedarLoom setup: agents on this machine", "", ` ${"agent".padEnd(12)}${"version".padEnd(10)}${"switcher".padEnd(30)}room now`];
  for (const name of AGENTS) {
    const file = program(agent(name).program);
    if (!file) continue;
    const r = agentRow(name, file);
    r.room.forEach((room, i) => lines.push(i ? ` ${"".padEnd(52)}${room}` : ` ${r.agent.padEnd(12)}${r.version.padEnd(10)}${r.switcher.padEnd(30)}${room}`));
    if (agent(name).models && selected.includes(name)) others.push({ agent: name, names: listedModels(name, process.env) });
  }
  console.log(lines.join("\n"));
  lines.length = 0;
  const config = resolveConfig({ project: null, skipProject: true });
  const { models: resolved, grades } = config;
  const value = (r) => (r.grade && r.effort ? { grade: r.grade, effort: r.effort.low === r.effort.high ? r.effort.low : [r.effort.low, r.effort.high] } : r.grade) ?? [...r.candidates.map(plain), ...(r.sized ?? []).map((c) => ({ ...plain(c), size: c.size, bench: c.bench }))];
  const monitor = Object.fromEntries(MONITOR_ROLES.map((role) => [role, value(resolved[role])]));
  const current = { build: value(resolved.build), review: resolved.review.map((r) => "command" in r ? { command: r.command } : value(r)), light: value(resolved.light), ...monitor };
  const notProposed = [];
  const proposable = [];
  for (const { agent: agent2, names } of others) {
    const missing = GRADES.flatMap((g) => rows(agent2, g, grades).map((c) => c.model)).filter((m) => !names?.includes(m));
    if (!names) notProposed.push(`${agent2} (no model list read)`);
    else if (missing.length) notProposed.push(`${agent2} (lists no model ${missing.join(", ")} of its grade rows; set grades.${agent2} in the user config)`);
    else proposable.push(agent2);
  }
  for (const name of AGENTS.filter(openModels)) if (selected.includes(name) && program(hostOf(name).program) && !config.agents.includes(name)) notProposed.push(`${name} (no model list read; its sessions run the open models of each grade where a model provider is configured)`);
  const agents = [...config.agents.filter((h) => !agent(h).models || proposable.includes(h)), ...proposable.filter((h) => !config.agents.includes(h))];
  for (const h of config.agents) if (!agents.includes(h)) notProposed.push(`${h} (leaves agents: not selected, or its list does not hold its grade rows)`);
  const own = (r) => r.layer !== "default" && r.candidates.length > 0;
  const set = { build: own(resolved.build), review: resolved.review.some((r) => r.layer !== "default"), light: own(resolved.light), ...Object.fromEntries(MONITOR_ROLES.map((role) => [role, own(resolved[role])])) };
  const changed = (models) => Object.fromEntries(Object.keys(models).filter((role) => set[role] || JSON.stringify(models[role]) !== JSON.stringify(current[role])).map((role) => [role, models[role]]));
  const modes = ["balanced", "strict"].map((mode) => {
    const models = propose(current, mode, agents, grades);
    const written = changed(models);
    const withAgents = mode === "balanced" && (agents.length > 1 || config.agents.length > 1);
    return { mode, models, doc: { ...withAgents ? { agents } : {}, ...Object.keys(written).length ? { models: written } : {} } };
  });
  const shown = (v) => isGrade(v) ? [`${gradeName(v)}${typeof v === "string" ? "" : ` at ${[v.effort].flat().join(" to ")}`}: ${agents.flatMap((h) => openModels(h) ? [`${h}, the first of its ${gradeName(v)} open models a route takes`] : rows(h, gradeName(v), grades).map((c) => described(c.effort !== void 0 ? { ...c, effort: startEffort(v) ?? c.effort } : c))).join(", ")}`] : v.map((c, i) => `${i + 1} ${described(c)}`);
  for (const { mode, models, doc } of modes) {
    lines.push("", mode === "balanced" ? `Proposed roles, balanced: each role a grade, its rows on each agent; a run goes to the agent whose room resets soonest, ties in this order: ${agents.join(", ")}` : "Proposed roles, strict: each role a candidate list, first with room wins");
    const role = (name, v) => shown(v).forEach((line, i) => lines.push(` ${(i ? "" : name).padEnd(10)}${line}`));
    role("build", models.build);
    models.review.forEach((r, i) => {
      const head = ` ${(i ? "" : "review").padEnd(10)}reviewer ${i + 1}: `;
      if (!isGrade(r) && !Array.isArray(r)) lines.push(`${head}command ${r.command} (kept)`);
      else shown(r).forEach((line, j) => lines.push(`${j ? "".padEnd(head.length) : head}${line}`));
    });
    role("light", models.light);
    for (const name of MONITOR_ROLES) {
      const v = models[name];
      if (v !== void 0) role(name, v);
    }
    lines.push(` ${"verifier".padEnd(10)}${verifierOf(doc, grades)} (derived)`);
  }
  if (notProposed.length) lines.push("", `Not proposed: ${notProposed.join("; ")}.`);
  for (const { mode, doc } of modes) lines.push("", Object.keys(doc).length ? `${mode}:
${JSON.stringify(doc, null, 2)}` : `${mode}: unchanged`);
  console.log(lines.join("\n"));
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
export {
  propose
};
