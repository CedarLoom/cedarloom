import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { modelFloors, projectFolder, resolveConfig } from "./config.mjs";
import { extensionChecks } from "./point-step.mjs";
import { validateChain, deleteFlowTemplate, loadFlowTemplate, MAX_FLOW_BYTES, MODEL_ROLES, planHashOf, previewFlowTemplate, saveFlowTemplate, STATIC_SCRIPT_IDS, STATIC_SCRIPTS, TEMPLATE_ID, validateFlowTemplate, FlowValidationError, isAgentStep, instructionFilesOf, isInstructionName, readInstructionFile, readInstructionFiles, RUN_VARIABLES, STEP_VARIABLE_FIELDS, variableOf } from "./flow.mjs";
import { gitProgram, hookFreeGit } from "./git.mjs";
import { help } from "./help.mjs";
import { resolvableSkills, resolveStepSkill } from "./skill-resolve.mjs";
import { userFolder } from "./state.mjs";
import { escaped, printableJson } from "./policy.mjs";
const BUILTIN_FLOWS = fileURLToPath(new URL("../skills/workflow/assets/flows", import.meta.url));
const SUFFIX = ".flow.json";
const CHAIN_SUFFIX = ".chain.json";
const USAGE = "usage: node core/flows.mjs list|catalog|show <id>|validate <file|->|resolve <id>|preview <file|->|save <file|-> --expect <planHash|none> [--scope user|project] [--json]|delete <id> --expect <planHash> [--scope user|project] [--json]";
class BadInput extends Error {
}
function projectTop() {
  if (!gitProgram()) return null;
  try {
    return hookFreeGit(process.cwd())("rev-parse", "--show-toplevel").trim() || null;
  } catch (e) {
    if (/^fatal: not a git repository/m.test(String(e.stderr ?? ""))) return null;
    throw e;
  }
}
function flowFolders(w) {
  return [
    { layer: "builtin", folder: BUILTIN_FLOWS },
    { layer: "user", folder: join(userFolder(w.env), "flows") },
    ...w.project === null ? [] : [{ layer: "project", folder: projectFolder(w.project, "flows") }]
  ];
}
const rootOf = (f, w) => f.layer === "project" ? w.project : f.folder;
const idOf = (layer, name, suffix) => layer === "builtin" ? `builtin/${name.slice(0, -suffix.length)}` : name.slice(0, -suffix.length);
function filesOf(w, suffix) {
  return flowFolders(w).flatMap(({ layer, folder }) => {
    let names;
    try {
      names = readdirSync(folder).filter((n) => n.endsWith(suffix)).sort();
    } catch (e) {
      if (e.code === "ENOENT") return [];
      throw e;
    }
    return names.map((n) => ({ id: idOf(layer, n, suffix), layer, file: join(folder, n), folder }));
  });
}
const templateFiles = (w) => filesOf(w, SUFFIX);
const chainFiles = (w) => filesOf(w, CHAIN_SUFFIX).filter((f) => f.layer !== "project");
const configOf = (layer, w) => resolveConfig(layer === "project" ? { project: w.project ?? ".", env: w.env } : { project: null, skipProject: true, env: w.env });
const checks = (layer, w) => {
  if (layer === "builtin") return { layer };
  const config = configOf(layer, w);
  return { layer, baseFloor: config.flow, ...layer === "project" ? { watcherContext: true, modelFloor: modelFloors(config.models) } : {} };
};
function load(f, w) {
  const loaded = f.layer === "builtin" ? validateFlowTemplate(readTemplateFile(f.file, true), { layer: "builtin" }) : null;
  const { template, planHash } = loaded === null ? loadFlowTemplate(f.file, { ...checks(f.layer, w), rootDir: rootOf(f, w) }) : { template: loaded, planHash: planHashOf(loaded) };
  if (template.id !== f.id) throw new Error(`${f.file}: its id ${template.id} is not ${f.id}, the id its file name gives`);
  return { template, planHash };
}
const instructionFolder = (layer, folder, w) => layer === "builtin" ? { folder, rootDir: folder, strictGroupWrite: false, trusted: true } : { folder, rootDir: layer === "project" ? w.project : folder, strictGroupWrite: layer === "user" };
function instructionNames(folder, under = "") {
  if (!under) {
    try {
      if (!lstatSync(join(folder, "instructions")).isDirectory()) return [];
    } catch {
      return [];
    }
  }
  let entries;
  try {
    entries = readdirSync(join(folder, "instructions", under), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
    const name = under ? `${under}/${e.name}` : e.name;
    if (e.isDirectory() && name.split("/").length < 8) return instructionNames(folder, name);
    return e.isFile() && isInstructionName(name) ? [name] : [];
  });
}
class FlowNotFoundError extends Error {
}
function findFlow(id, w, owner = false) {
  const found = templateFiles({ ...w, project: null }).find((f) => f.id === id) ?? (owner || w.project === null ? void 0 : templateFiles(w).find((f) => f.id === id));
  if (!found) throw new FlowNotFoundError(`flow template ${id}: not found`);
  return found;
}
function loadFlowById(id, opts) {
  const w = { project: opts.project, env: opts.env ?? process.env };
  const found = findFlow(id, w, opts.owner);
  const loaded = load(found, w);
  return { ...loaded, layer: found.layer, instructions: opts.instructions ? readInstructionFiles(loaded.template, instructionFolder(found.layer, found.folder, w)) : [] };
}
function loadFlowAtRef(id, at, env = process.env) {
  try {
    return loadFlowById(id, { project: null, env, owner: true });
  } catch (e) {
    if (!(e instanceof FlowNotFoundError) || id.startsWith("builtin/") || !TEMPLATE_ID.test(id)) throw e;
  }
  if (chainFiles({ project: null, env }).some((c) => c.id === id)) throw new FlowValidationError(`flow template ${id}: a flow chain has this id`);
  const path = `.cedarloom/flows/${id}${SUFFIX}`;
  at.fetch?.();
  let known = true;
  try {
    at.git("rev-parse", "--verify", "--quiet", `${at.ref}^{commit}`);
  } catch {
    known = false;
  }
  const entry = known ? at.git("ls-tree", "--long", at.ref, "--", path).trim() : "";
  if (entry === "") throw new FlowNotFoundError(`flow template ${id}: not found`);
  const [, blob, size] = /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t/.exec(entry) ?? [];
  if (blob === void 0 || Number(size) > MAX_FLOW_BYTES) throw new FlowValidationError(`${path}: not a plain file of at most ${MAX_FLOW_BYTES} bytes`);
  let raw;
  const text = at.git("cat-file", "blob", blob);
  if (text.includes("\uFFFD")) throw new FlowValidationError(`${path}: not UTF-8`);
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new FlowValidationError(`${path}: invalid JSON (${e.message})`);
  }
  const template = validateFlowTemplate(raw, { layer: "project", baseFloor: at.flow, watcherContext: true, modelFloor: at.modelFloor });
  if (template.id !== id) throw new FlowValidationError(`${path}: its id ${template.id} is not ${id}, the id its file name gives`);
  return { template, planHash: planHashOf(template) };
}
function loadChain(f, w) {
  const chain = validateChain(readTemplateFile(f.file, f.layer === "builtin"), f.layer);
  if (chain.id !== f.id) throw new Error(`${f.file}: its id ${chain.id} is not ${f.id}, the id its file name gives`);
  if (templateFiles(w).some((t) => t.id === chain.id)) throw new FlowValidationError(`flow chain ${chain.id}: a flow template has its id too`);
  const chains = new Set(chainFiles(w).map((c) => c.id));
  for (const link of chain.chain) {
    if (chains.has(link)) throw new FlowValidationError(`flow chain ${chain.id}: ${link} is a chain, which no chain names`);
    load(findFlow(link, w, true), w);
  }
  return chain;
}
function loadChainById(id, opts) {
  const w = { project: opts.project, env: opts.env ?? process.env };
  const found = chainFiles(w).filter((f) => f.id === id).at(-1);
  return found === void 0 ? null : { chain: loadChain(found, w), layer: found.layer, file: found.file };
}
function target(id, scope, w) {
  if (scope === "project" && w.project === null) throw new BadInput("--scope project: the current folder is in no git repository");
  const folder = scope === "project" ? projectFolder(w.project, "flows") : join(userFolder(w.env), "flows");
  if (id.startsWith("builtin/")) throw new Error(`flow template ${id}: builtin templates are read-only`);
  return { id, layer: scope, file: join(folder, `${id}${SUFFIX}`), folder };
}
const STDIN_WAIT_MS = 10;
const STDIN_TIMEOUT_MS = 3e4;
const STDIN_WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));
function readBoundedJson(fd, label) {
  const buf = Buffer.alloc(MAX_FLOW_BYTES + 1);
  let size = 0;
  let waited = 0;
  while (size < buf.length) {
    let n;
    try {
      n = readSync(fd, buf, size, buf.length - size, null);
    } catch (e) {
      const code = e.code;
      if (code === "EINTR") continue;
      if (code === "EAGAIN") {
        if (waited >= STDIN_TIMEOUT_MS) throw new Error(`${label}: timed out waiting for input`);
        Atomics.wait(STDIN_WAIT_BUF, 0, 0, STDIN_WAIT_MS);
        waited += STDIN_WAIT_MS;
        continue;
      }
      if (code === "EOF") break;
      throw e;
    }
    if (n === 0) break;
    size += n;
  }
  if (size > MAX_FLOW_BYTES) throw new Error(`${label}: exceeds ${MAX_FLOW_BYTES} byte limit`);
  const text = buf.toString("utf8", 0, size);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${label}: invalid JSON (${e.message})`);
  }
}
function readTemplateFile(file, noFollow = false) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (noFollow ? constants.O_NOFOLLOW ?? 0 : 0));
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a plain file`);
    return readBoundedJson(fd, file);
  } finally {
    closeSync(fd);
  }
}
const runsOn = (s) => s.model !== void 0 ? `, on ${[s.agent, s.model, s.effort].filter(Boolean).join(" ")}` : s.modelRole !== void 0 ? `, on the ${s.modelRole} role` : "";
function idIn(raw, file) {
  const id = raw?.id;
  if (typeof id !== "string") throw new Error(`${file}: flow.id: invalid template id`);
  return id;
}
function main(argv, out) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { json: { type: "boolean", default: false }, scope: { type: "string" }, expect: { type: "string" } } });
  const [sub, arg, ...extra] = positionals;
  let top;
  const w = { get project() {
    return top === void 0 ? top = projectTop() : top;
  }, env: process.env };
  const scope = values.scope ?? "project";
  const takesScope = sub === "validate" || sub === "preview" || sub === "save" || sub === "delete";
  if (extra.length || (sub === "list" || sub === "catalog") !== (arg === void 0) || values.scope !== void 0 && !takesScope || values.expect !== void 0 !== (sub === "save" || sub === "delete")) throw new BadInput(USAGE);
  if (scope !== "user" && scope !== "project") throw new BadInput(USAGE);
  const print = (json, lines) => out(values.json ? printableJson(json) : lines.map((l) => escaped(l)).join("\n"));
  switch (sub) {
    case "list": {
      const listed = templateFiles(w).map((f) => {
        try {
          const { template, planHash } = load(f, w);
          return { id: f.id, name: template.name, layer: f.layer, file: f.file, planHash };
        } catch (e) {
          return { id: f.id, layer: f.layer, file: f.file, error: e.message };
        }
      });
      const chains = chainFiles(w).map((f) => {
        try {
          const c = loadChain(f, w);
          return { id: f.id, name: c.name, layer: f.layer, file: f.file, chain: c.chain };
        } catch (e) {
          return { id: f.id, layer: f.layer, file: f.file, error: e.message };
        }
      });
      print({ templates: listed, chains }, listed.length || chains.length ? [...listed, ...chains].map((t) => `${t.id} (${t.layer})${"error" in t ? `: invalid: ${t.error}` : `: ${t.name}${"chain" in t ? `, chain of ${t.chain.join(", then ")}` : ""}`}`) : ["no flow templates"]);
      return [...listed, ...chains].some((t) => "error" in t) ? 1 : 0;
    }
    case "catalog": {
      const skills = resolvableSkills({ ...w.project === null ? {} : { projectRoot: w.project }, env: w.env });
      const scripts = STATIC_SCRIPT_IDS.map((id) => ({ id, writeAccess: STATIC_SCRIPTS[id].requiredWriteAccess, watcherSafe: STATIC_SCRIPTS[id].watcherSafe }));
      const instructions = flowFolders(w).flatMap(({ layer, folder }) => instructionNames(folder).flatMap((file) => {
        try {
          return [{ file, layer, sha256: readInstructionFile(file, instructionFolder(layer, folder, w)).sha256 }];
        } catch (e) {
          if (e instanceof FlowValidationError) return [];
          throw e;
        }
      }));
      const variables = [...RUN_VARIABLES, ...STEP_VARIABLE_FIELDS.map((f) => `steps.<id>.${f}`)].map((name) => ({ name, class: variableOf(name.replace("<id>", "id"))?.untrusted ? "untrusted" : "safe" }));
      print({ skills, scripts, modelRoles: MODEL_ROLES, instructions, variables }, [...skills.map((s) => `skill ${s.name} (${s.layer})`), ...scripts.map((s) => `script ${s.id} (${s.writeAccess}${s.watcherSafe ? ", watcher-safe" : ""})`), ...instructions.map((i) => `instruction ${i.file} (${i.layer})`), `model roles: ${MODEL_ROLES.join(", ")}`, `variables: ${variables.map((v) => `{{${v.name}}}${v.class === "untrusted" ? " (untrusted)" : ""}`).join(", ")}`]);
      return 0;
    }
    case "show": {
      const f = findFlow(arg, w);
      const { template, planHash } = load(f, w);
      const ext = extensionChecks(resolveConfig(w.project === null ? { project: null, skipProject: true, env: w.env } : { project: w.project, env: w.env }).flow.points, w.env);
      print({ id: f.id, layer: f.layer, file: f.file, planHash, template, extensionChecks: ext }, [`${f.id} (${f.layer}): ${template.name}`, template.description, `file ${f.file}`, `planHash ${planHash}`, `entry ${template.entry}`, ...template.steps.map((s) => `- ${s.id}: ${s.kind}${"role" in s && s.role ? `, ${s.role}` : ""}${isAgentStep(s) || s.kind === "merge" ? runsOn(s) : ""}${"transitions" in s ? ` -> ${Object.entries(s.transitions).map(([k, v]) => `${k} ${v}`).join(", ")}` : ` (${s.outcome})`}`), ...ext.map((c) => `check ${c.point}: ext ${c.extension}/${c.check} (${c.layer})${c.why === null ? "" : `: runs nothing, ${c.why}`}`)]);
      return 0;
    }
    case "resolve": {
      const { template, layer, instructions: read } = loadFlowById(arg, { ...w, instructions: true });
      const instructions = read.map((i) => ({ step: i.step, file: i.file, layer, path: i.path, sha256: i.sha256 }));
      const steps = template.steps.flatMap((s) => {
        if (s.kind !== "skill" && s.kind !== "merge") return [];
        const r = resolveStepSkill(s.skill, { ...w.project === null ? {} : { projectRoot: w.project }, env: w.env });
        return [{ step: s.id, skill: r.skill, layer: r.layer, path: r.path, sha256: r.sha256 }];
      });
      print({ id: template.id, steps, instructions }, [...steps.map((s) => `${s.step}: ${s.skill} (${s.layer}) ${s.path}`), ...instructions.map((i) => `${i.step}: instruction ${i.file} (${i.layer}) ${i.path}`)]);
      return 0;
    }
    case "validate":
    case "preview":
    case "save": {
      const expected = values.expect === void 0 || values.expect === "none" ? null : values.expect;
      if (expected !== null && !/^[0-9a-f]{64}$/.test(expected)) throw new BadInput("--expect: a planHash (64 hex characters) or none");
      const fromStdin = arg === "-";
      const file = fromStdin ? "<stdin>" : resolve(arg);
      const raw = fromStdin ? readBoundedJson(0, "<stdin>") : readTemplateFile(file);
      if (sub === "validate") {
        const template = validateFlowTemplate(raw, checks(scope, w));
        if (instructionFilesOf(template.steps).length) readInstructionFiles(template, instructionFolder(scope, target(template.id, scope, w).folder, w));
        const planHash = planHashOf(template);
        print({ valid: true, id: template.id, scope, planHash }, [`${template.id}: valid for the ${scope} folder, planHash ${planHash}`]);
        return 0;
      }
      const to = target(idIn(raw, file), scope, w);
      if (sub === "preview") {
        const p = previewFlowTemplate(raw, { ...checks(scope, w), file: to.file, rootDir: rootOf(to, w) });
        const { template: _, ...rest } = p;
        print({ id: to.id, file: to.file, ...rest }, [`${to.id} -> ${to.file}`, `planHash ${p.previousPlanHash ?? "none"} -> ${p.nextPlanHash}${p.changed ? "" : " (unchanged)"}`, ...["stepsAdded", "stepsRemoved", "stepsChanged"].filter((k) => p[k].length).map((k) => `${k}: ${p[k].join(", ")}`)]);
        return 0;
      }
      const previewed = previewFlowTemplate(raw, { ...checks(scope, w), file: to.file, rootDir: rootOf(to, w) });
      readInstructionFiles(previewed.template, instructionFolder(scope, to.folder, w));
      const before = previewed.previousPlanHash;
      if (before !== expected) throw new Error(`${to.file}: planHash mismatch: ${before ?? "no template"}, expected ${expected ?? "none"}`);
      if (scope === "user") mkdirSync(to.folder, { recursive: true, mode: 448 });
      const saved = saveFlowTemplate(to.file, raw, { ...checks(scope, w), expectedPlanHash: expected, rootDir: rootOf(to, w) });
      print({ id: to.id, file: saved.file, previousPlanHash: saved.previousPlanHash, planHash: saved.planHash }, [`${to.id} saved to ${saved.file}`, `planHash ${saved.previousPlanHash ?? "none"} -> ${saved.planHash}`]);
      return 0;
    }
    case "delete": {
      if (!/^[0-9a-f]{64}$/.test(values.expect)) throw new BadInput("--expect: the planHash (64 hex characters) of the template to delete");
      if (!TEMPLATE_ID.test(arg)) throw new BadInput(`${arg}: not a flow template id`);
      const to = target(arg, scope, w);
      const deleted = deleteFlowTemplate(to.file, { layer: scope, expectedPlanHash: values.expect, rootDir: rootOf(to, w) });
      print({ id: to.id, scope, file: deleted.file, deletedPlanHash: deleted.deletedPlanHash }, [`${to.id} deleted from ${deleted.file}`, `planHash ${deleted.deletedPlanHash}`]);
      return 0;
    }
    default:
      throw new BadInput(USAGE);
  }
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
    process.exitCode = main(process.argv.slice(2), (text) => console.log(text));
  } catch (e) {
    const code = e.code;
    console.error(escaped(e.message.split("\n")[0] ?? ""));
    process.exitCode = e instanceof BadInput || code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" || code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" || code === "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL" ? 2 : 1;
  }
}
export {
  FlowNotFoundError,
  loadChainById,
  loadFlowAtRef,
  loadFlowById
};
