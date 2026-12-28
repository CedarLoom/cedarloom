// Where flow templates live (docs/decisions/0013-flow-templates-and-run-journal.md), and `cedarloom flow` on them through packages/config/src/flow.mts.
// Builtin templates: the workflow skill's assets/flows/<name>.flow.json, id builtin/<name>. Extension templates: flows/<name>.flow.json of an
// approved extension, or a switched-on one that ships with CedarLoom, id <extension id>/<name> (packages/extensions/src/flows.mts). User templates: <user folder>/flows/<id>.flow.json
// ($XDG_CONFIG_HOME/cedarloom/flows). Project templates: <repository top>/.cedarloom/flows/<id>.flow.json. An id in both the project and
// the user folder is the user's. A template may only tighten flow.gates: a user or extension template the user config's, a project template the
// user, local and project config's, and a project template is checked tighten-only in the rest too.
// Usage: cedarloom flow list [--json]
//        cedarloom flow catalog [--json]
//        cedarloom flow show <id> [--json]
//        cedarloom flow validate <file|-> [--scope user|project] [--json]
//        cedarloom flow resolve <id> [--json]
//        cedarloom flow preview <file|-> [--scope user|project] [--json]
//        cedarloom flow save <file|-> --expect <planHash|none> [--scope user|project] [--json]
//        cedarloom flow delete <id> --expect <planHash> [--scope user|project] [--json]
// show, validate, save and delete take a flow chain too (<id>.chain.json, the user folder only); show and delete name what uses the flow.
// catalog lists, reading no network, what a template's steps can name: each skill that resolves with its layer, the static scripts, the
// model roles and each instruction file a step could read, with its layer and sha256. resolve gives the skill file of each skill and
// merge step and the instruction file of each instruction step. validate and save read each instruction file a step names, as a run
// reads it. validate, preview and save read the template from <file> (or stdin for `-`) and check it for the scope (project by default); preview and save compare it
// with the template of its id in that scope's folder, and save writes it there only while that template's planHash is --expect (none:
// no template yet). delete removes the template of <id> from that scope's folder only while its planHash is --expect; a builtin
// or extension flow is read-only. Run in the repository: the project folder is the top of the current folder's git repository. Exit 0 ok, 1 an invalid
// template, an unknown id, a stale --expect or a failed read, write or delete, 2 bad input.
import { createHash } from 'node:crypto';
import { closeSync, constants, type Dirent, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { modelFloors, projectFolder, Refused, resolveConfig } from '@cedarloom/config/config';
import { configUses, type FlowUses, usedText } from './flow-uses.mts';
import { extensionChecks } from './point-step.mts';
import { type AgentFlowStep, type MergeFlowStep, type FlowChain, type FlowFloor, type FlowLayer, type ModelFloor, type FlowTemplate, isChain, validateChain, savedPlanHash, saveFlowChain, deleteFlowTemplate, extensionOf, loadFlowTemplate, stepSkillsOf, MAX_FLOW_BYTES, MODEL_ROLES, planHashOf, runHashOf, previewFlowTemplate, saveFlowTemplate, FlowPlanHashMismatchError, STATIC_SCRIPT_IDS, STATIC_SCRIPTS, TEMPLATE_ID, validateFlowTemplate, FlowValidationError, isAgentStep, placedSteps, instructionFilesOf, isInstructionName, readInstructionFile, readInstructionFiles, type InstructionFile, type InstructionFolder, RUN_VARIABLES, STEP_VARIABLE_FIELDS, variableOf } from '@cedarloom/config/flow';
import { approvedCommits, approvedFlows, approvedTemplate } from '@cedarloom/extensions/flows';
import { GitFailed } from '@cedarloom/extensions/verify';
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { resolvableSkills, resolveStepSkill } from './skill-resolve.mts';
import { stateFolder, userFolder } from '@cedarloom/shared/state';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { type Coded, Failure, report } from '@cedarloom/shared/failure';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';

const BUILTIN_FLOWS = join(PLUGIN, 'skills/workflow/assets/flows');
const SUFFIX = '.flow.json';
const CHAIN_SUFFIX = '.chain.json';
const USAGE = 'usage: cedarloom flow list|catalog|show <id>|validate <file|->|resolve <id>|preview <file|->|save <file|-> --expect <planHash|none> [--scope user|project] [--json]|delete <id> --expect <planHash> [--scope user|project] [--json]';

class BadInput extends Error {}

type Where = { project: string | null; env: NodeJS.ProcessEnv };
type Found = { id: string; layer: FlowLayer; file: string; folder: string };

// The top of the current folder's git repository, or null outside one or without git. Any other failure, such as a repository config
// hookFreeGit refuses or a repository git calls dubious, is thrown: the project's templates must not silently drop out.
function projectTop(): string | null {
  if (!gitProgram()) return null;
  try { return hookFreeGit(process.cwd())('rev-parse', '--show-toplevel').trim() || null; } catch (e) {
    if (/^fatal: not a git repository/m.test(String((e as { stderr?: unknown }).stderr ?? ''))) return null;
    throw e;
  }
}

// Each layer's folder, the project's only in a repository. The project's .cedarloom and flows may not be links (projectFolder): a
// cloned repository would send reads and writes out of it. The user folder is the user's own, so a link there (a dotfiles manager) is
// followed.
function flowFolders(w: Where): { layer: FlowLayer; folder: string }[] {
  return [
    { layer: 'builtin' as const, folder: BUILTIN_FLOWS },
    { layer: 'user' as const, folder: join(userFolder(w.env), 'flows') },
    ...(w.project === null ? [] : [{ layer: 'project' as const, folder: projectFolder(w.project, 'flows') }]),
  ];
}

// The folder packages/config/src/flow.mts checks each segment from: the repository top for a project template, so .cedarloom is checked too.
const rootOf = (f: Found, w: Where) => (f.layer === 'project' ? (w.project as string) : f.folder);

// The template or chain id a file name in a layer's folder stands for.
const idOf = (layer: FlowLayer, name: string, suffix: string) => (layer === 'builtin' ? `builtin/${name.slice(0, -suffix.length)}` : name.slice(0, -suffix.length));

// Every file of suffix in every layer's folder, the project's last; a missing folder holds none.
function filesOf(w: Where, suffix: string): Found[] {
  return flowFolders(w).flatMap(({ layer, folder }) => {
    let names: string[];
    try { names = readdirSync(folder).filter((n) => n.endsWith(suffix)).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
    return names.map((n) => ({ id: idOf(layer, n, suffix), layer, file: join(folder, n), folder }));
  });
}
const templateFiles = (w: Where) => filesOf(w, SUFFIX);
const extensionFiles = (w: Where): Found[] => approvedFlows(w.env).map((flow) => ({ ...flow, layer: 'extension' }));
// The chain files of the builtin and user layers: a repository's flows folder holds no chain, as no run follows a project's.
const chainFiles = (w: Where) => filesOf(w, CHAIN_SUFFIX).filter((f) => f.layer !== 'project');

// The config a template of layer is held to, as a run takes it: the user config's for a user template, read without a repository, and
// the user, local and project config's for a project template.
const configOf = (layer: FlowLayer, w: Where) => resolveConfig(layer === 'project' ? { project: w.project ?? '.', env: w.env } : { project: null, skipProject: true, env: w.env });
// A project template runs at the watcher's points, so it is held to their rule too: no command beyond a watcher-safe script. Its step
// models are held to the config's model roles.
const checks = (layer: FlowLayer, w: Where) => {
  if (layer === 'builtin') return { layer };
  const config = configOf(layer, w);
  return { layer, baseFloor: config.flow, ...(layer === 'project' ? { watcherContext: true, modelFloor: modelFloors(config.models) } : {}) };
};

// A template file loaded and checked for its layer; its id must be the one its file name gives. A builtin one is the plugin's install,
// trusted as the plugin is: its folder may belong to another account (a system-wide install), which the folder checks would refuse.
// commit: the extension and commit an extension's template was read at.
function load(f: Found, w: Where): { template: FlowTemplate; planHash: string; commit?: string } {
  if (f.layer === 'extension') {
    const read = ofExtension(() => approvedTemplate(f.id, w.env));
    if (read === null) throw new FlowNotFoundError(`flow template ${f.id}: not found`);
    return { ...read, planHash: planHashOf(read.template) };
  }
  const loaded = f.layer === 'builtin' ? validateFlowTemplate(readTemplateFile(f.file, true), { layer: 'builtin' }) : null;
  const { template, planHash } = loaded === null ? loadFlowTemplate(f.file, { ...checks(f.layer, w), rootDir: rootOf(f, w) }) : { template: loaded, planHash: planHashOf(loaded) };
  if (template.id !== f.id) throw new Error(`${f.file}: its id ${template.id} is not ${f.id}, the id its file name gives`);
  return { template, planHash };
}

// What read gives of an extension. One that is not approved, off, changed or removed refuses the flow, which ends its runs; a refused user
// config is no fault of the extension's, nor is a git that failed.
function ofExtension<T>(read: () => T): T {
  try { return read(); } catch (e) { throw e instanceof Refused || e instanceof GitFailed ? e : new FlowValidationError((e as Error).message); }
}

// Where a template of layer in folder reads its instruction files: below the repository top for a project one, below its own folder for
// a user one, and from the plugin's install for a builtin one.
const instructionFolder = (layer: FlowLayer, folder: string, w: Where): InstructionFolder =>
  layer === 'builtin' ? { folder, rootDir: folder, strictGroupWrite: false, trusted: true } : { folder, rootDir: layer === 'project' ? (w.project as string) : folder, strictGroupWrite: layer === 'user' };

// The .md files below a layer's instructions folder whose names a step may give, in name order: none below an instructions folder that is
// a link or no folder, and links, other files and folders this user cannot read left out.
function instructionNames(folder: string, under = ''): string[] {
  if (!under) {
    try { if (!lstatSync(join(folder, 'instructions')).isDirectory()) return []; } catch { return []; }
  }
  let entries: Dirent[];
  try { entries = readdirSync(join(folder, 'instructions', under), { withFileTypes: true }); } catch { return []; }
  return entries.sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
    const name = under ? `${under}/${e.name}` : e.name;
    if (e.isDirectory() && name.split('/').length < 8) return instructionNames(folder, name);
    return e.isFile() && isInstructionName(name) ? [name] : [];
  });
}

// No template of the id in any layer it was looked for in.
export class FlowNotFoundError extends Error {}

// The template of id: a builtin/ id from the builtin folder, an extension's from that extension alone, any other the user's, else the project's,
// which so never replaces a template of the owner's; owner: never the project's, whose folder is then not read.
function findFlow(id: string, w: Where, owner = false): Found {
  if (extensionOf(id) !== null) {
    const shipped = extensionFiles(w).find((f) => f.id === id);
    if (!shipped) {
      // Throws a refused user config, under which an extension that ships with CedarLoom counts as off.
      configOf('extension', w);
      throw new FlowNotFoundError(`flow template ${id}: no approved extension ships it`);
    }
    return shipped;
  }
  const found = templateFiles({ ...w, project: null }).find((f) => f.id === id) ?? (owner || w.project === null ? undefined : templateFiles(w).find((f) => f.id === id));
  if (!found) throw new FlowNotFoundError(`flow template ${id}: not found`);
  return found;
}

// The template of id as a run takes it: found as findFlow finds it, checked for its
// layer as load checks it (a project one with its folder refusing links, held to the watcher's points and the config's model roles).
// project: the repository top, null outside one. owner: the builtin, extension and user templates alone, for a pick of the owner's config.
// instructions: also read the instruction files its steps name, as a run's start records them; a later read of the template reads none,
// so a file changed or removed since changes no run. Its planHash is runHashOf the template and also covers the commit of each extension the template or a skill of its steps
// comes from, so the run ends once one is changed, removed or no longer approved.
export function loadFlowById(id: string, opts: { project: string | null; env?: NodeJS.ProcessEnv | undefined; owner?: boolean; instructions?: boolean }): { template: FlowTemplate; planHash: string; layer: FlowLayer; instructions: InstructionFile[] } {
  const w = { project: opts.project, env: opts.env ?? process.env };
  const found = findFlow(id, w, opts.owner);
  const { commit, ...loaded } = load(found, w);
  // An extension's template names no other's skill.
  const commits = commit !== undefined ? [commit] : ofExtension(() => approvedCommits(stepSkillsOf(loaded.template.steps), w.env));
  const runHash = runHashOf(loaded.template);
  const planHash = commits.length ? createHash('sha256').update([runHash, ...commits].join('\n')).digest('hex') : runHash;
  return { ...loaded, planHash, layer: found.layer, instructions: opts.instructions ? readInstructionFiles(loaded.template, instructionFolder(found.layer, found.folder, w)) : [] };
}

// The template of id a run is picked for, as loadFlowById finds it, but the project's file from the repository's commit at.ref and not its
// folder: a builtin, extension or user template of the id first, else the file at that commit, which at.fetch brings up to date first. It is a plain file
// of at most MAX_FLOW_BYTES (a link, or a folder in its place, is refused), held to at.flow, the config's gates, at.modelFloor and the
// watcher's points, so it may only add or tighten steps. Its instruction files are checked where the run starts, from the worktree.
export function loadFlowAtRef(id: string, at: { git: (...args: string[]) => string; ref: string; flow: FlowFloor; modelFloor: ModelFloor; fetch?: () => void }, env: NodeJS.ProcessEnv = process.env): { template: FlowTemplate; planHash: string } {
  try { return loadFlowById(id, { project: null, env, owner: true }); } catch (e) { if (!(e instanceof FlowNotFoundError) || id.includes('/') || !TEMPLATE_ID.test(id)) throw e; }
  // The id of the owner's chain is no repository template's: a run of that id starts the chain, not the file checked here.
  if (chainFiles({ project: null, env }).some((c) => c.id === id)) throw new FlowValidationError(`flow template ${id}: a flow chain has this id`);
  const path = `.cedarloom/flows/${id}${SUFFIX}`;
  at.fetch?.();
  let known = true;
  try { at.git('rev-parse', '--verify', '--quiet', `${at.ref}^{commit}`); } catch { known = false; }
  const entry = known ? at.git('ls-tree', '--long', at.ref, '--', path).trim() : '';
  if (entry === '') throw new FlowNotFoundError(`flow template ${id}: not found`);
  const [, blob, size] = /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t/.exec(entry) ?? [];
  if (blob === undefined || Number(size) > MAX_FLOW_BYTES) throw new FlowValidationError(`${path}: not a plain file of at most ${MAX_FLOW_BYTES} bytes`);
  let raw: unknown;
  // shortcut: git decodes the blob leniently, so a replacement character stands for a byte UTF-8 refuses, and a template that holds one is refused too.
  const text = at.git('cat-file', 'blob', blob);
  if (text.includes('\uFFFD')) throw new FlowValidationError(`${path}: not UTF-8`);
  try { raw = JSON.parse(text); } catch (e) { throw new FlowValidationError(`${path}: invalid JSON (${(e as Error).message})`); }
  const template = validateFlowTemplate(raw, { layer: 'project', baseFloor: at.flow, watcherContext: true, modelFloor: at.modelFloor });
  if (template.id !== id) throw new FlowValidationError(`${path}: its id ${template.id} is not ${id}, the id its file name gives`);
  return { template, planHash: runHashOf(template) };
}

// A chain file loaded and checked: its id the one its file name gives and no template's, and each link a builtin, extension or user template that
// loads, no chain.
function loadChain(f: Found, w: Where): FlowChain {
  const chain = readChain(f);
  checkLinks(chain, w);
  return chain;
}

// A chain file's document, its shape and id checked and its links not.
function readChain(f: Found): FlowChain {
  const chain = validateChain(readTemplateFile(f.file, f.layer === 'builtin'), f.layer);
  if (chain.id !== f.id) throw new Error(`${f.file}: its id ${chain.id} is not ${f.id}, the id its file name gives`);
  return chain;
}

// Throws where a template has the chain's id too, or a link is a chain or no builtin, extension or user template that loads.
function checkLinks(chain: FlowChain, w: Where): void {
  if (templateFiles(w).some((t) => t.id === chain.id)) throw new FlowValidationError(`flow chain ${chain.id}: a flow template has its id too`);
  const chains = new Set(chainFiles(w).map((c) => c.id));
  for (const link of chain.chain) {
    if (chains.has(link)) throw new FlowValidationError(`flow chain ${chain.id}: ${link} is a chain, which no chain names`);
    try { load(findFlow(link, w, true), w); } catch (e) {
      if (e instanceof FlowNotFoundError || e instanceof FlowValidationError) throw new FlowValidationError(`flow chain ${chain.id}: ${link}: ${e.message}`);
      throw e;
    }
  }
}

// The owner's layers alone: a chain is the owner's, so its checks and its file read no repository.
const ownerOf = (w: Where): Where => ({ project: null, env: w.env });

// The builtin or user chain file of id, none where an owner's template has the id, as every command takes the template then.
function chainFile(id: string, w: Where): Found | undefined {
  const own = ownerOf(w);
  return templateFiles(own).some((t) => t.id === id) ? undefined : chainFiles(own).filter((f) => f.id === id).at(-1);
}

// The chains of files that name id; one whose document does not read names none.
const chainsNaming = (id: string, w: Where) => chainFiles(ownerOf(w)).filter((f) => {
  try { return readChain(f).chain.includes(id); } catch { return false; }
}).map((f) => f.id);

// What uses the flow of id in layer: chains, triggers and defaults. Nothing uses a project template the owner's flow of its id stands before.
function usesOf(id: string, layer: FlowLayer, w: Where): FlowUses {
  const own = ownerOf(w);
  if (layer === 'project' && [...templateFiles(own), ...chainFiles(own)].some((f) => f.id === id)) return { chains: [], triggers: [], defaults: [], unread: [] };
  return { chains: layer === 'project' ? [] : chainsNaming(id, w), ...configUses(id, layer !== 'project', w) };
}

// The chain of id, checked as loadChain checks it, or null where no chain has it.
export function loadChainById(id: string, opts: { project: string | null; env?: NodeJS.ProcessEnv | undefined }): { chain: FlowChain; layer: FlowLayer; file: string } | null {
  const w = { project: opts.project, env: opts.env ?? process.env };
  const found = chainFiles(w).filter((f) => f.id === id).at(-1);
  return found === undefined ? null : { chain: loadChain(found, w), layer: found.layer, file: found.file };
}

// The file of id in scope's folder, where save writes it.
function target(id: string, scope: 'user' | 'project', w: Where, suffix = SUFFIX): Found {
  if (scope === 'project' && w.project === null) throw new BadInput('--scope project: the current folder is in no git repository');
  const folder = scope === 'project' ? projectFolder(w.project as string, 'flows') : join(userFolder(w.env), 'flows');
  if (id.includes('/')) throw new Error(`flow template ${id}: the templates CedarLoom and extensions ship are read-only`);
  return { id, layer: scope, file: join(folder, `${id}${suffix}`), folder };
}

const STDIN_WAIT_MS = 10;
const STDIN_TIMEOUT_MS = 30_000;
const STDIN_WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));

// Reads at most MAX_FLOW_BYTES of UTF-8 JSON from an open descriptor without buffering an unbounded stream or file.
function readBoundedJson(fd: number, label: string): unknown {
  // One byte past the limit is read at most: a file or stream that grows, or reports no size as /proc does, is cut there.
  const buf = Buffer.alloc(MAX_FLOW_BYTES + 1);
  let size = 0;
  let waited = 0;
  while (size < buf.length) {
    let n: number;
    try { n = readSync(fd, buf, size, buf.length - size, null); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EINTR') continue;
      if (code === 'EAGAIN') {
        // Stdin can be non-blocking when inherited from a parent Node process that touched process.stdin.
        if (waited >= STDIN_TIMEOUT_MS) throw new Error(`${label}: timed out waiting for input`);
        Atomics.wait(STDIN_WAIT_BUF, 0, 0, STDIN_WAIT_MS);
        waited += STDIN_WAIT_MS;
        continue;
      }
      if (code === 'EOF') break;
      throw e;
    }
    if (n === 0) break;
    size += n;
  }
  if (size > MAX_FLOW_BYTES) throw new Error(`${label}: exceeds ${MAX_FLOW_BYTES} byte limit`);
  const text = buf.toString('utf8', 0, size);
  try { return JSON.parse(text); } catch (e) { throw new Error(`${label}: invalid JSON (${(e as Error).message})`); }
}

// A template file's JSON: a plain file of at most MAX_FLOW_BYTES, opened without waiting for a writer (a FIFO). A builtin one follows no link.
function readTemplateFile(file: string, noFollow = false): unknown {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (noFollow ? (constants.O_NOFOLLOW ?? 0) : 0));
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a plain file`);
    return readBoundedJson(fd, file);
  } finally { closeSync(fd); }
}

// What an agent or merge step runs on: its own model, which wins over its model role, else that role.
const runsOn = (s: AgentFlowStep | MergeFlowStep) => (s.model !== undefined ? `, on ${[s.agent, s.model, s.effort].filter(Boolean).join(' ')}` : s.modelRole !== undefined ? `, on the ${s.modelRole} role` : '');

function idIn(raw: unknown, file: string): string {
  const id = (raw as { id?: unknown } | null)?.id;
  if (typeof id !== 'string') throw new Error(`${file}: flow.id: invalid template id`);
  return id;
}

// The template validate, preview or save read, for the code of its refusal.
let draft: unknown;
// The id of the draft's step that a reason of this script names, by its place (steps[<n>]) or its id (step <id>, step id: <id>).
function stepIn(reason: string): string | undefined {
  const steps = (draft as { steps?: unknown } | null | undefined)?.steps;
  const ids = (Array.isArray(steps) ? steps : []).map((s: { id?: unknown } | null) => s?.id);
  const at = /\bsteps\[(\d+)\]/.exec(reason)?.[1];
  const named = at !== undefined ? ids[Number(at)] : [...reason.matchAll(/\bstep (?:id: )?([^\s:,()]+)/g)].map((m) => m[1]).find((id) => ids.includes(id));
  return typeof named === 'string' ? named : undefined;
}
// The code of a failure of sub on target, a template's id or a file; none where it has no code of its own.
function codeOf(e: unknown, reason: string, sub = '', target = ''): Coded | undefined {
  if (e instanceof FlowNotFoundError) return { code: 'flow.unknown', params: { id: target } };
  if (e instanceof FlowPlanHashMismatchError) return { code: 'flow.conflict', params: { id: sub === 'delete' ? target : idIn(draft, target), expected: e.expectedPlanHash ?? 'none', actual: e.actualPlanHash ?? 'none' } };
  if (!['validate', 'preview', 'save', 'delete'].includes(sub)) return undefined;
  const step = stepIn(reason);
  return { code: 'flow.invalid', params: { reason, ...(step === undefined ? {} : { step }) } };
}

function main(argv: string[], out: (text: string) => void): number {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { json: { type: 'boolean', default: false }, scope: { type: 'string' }, expect: { type: 'string' } } });
  const [sub, arg, ...extra] = positionals;
  // Found on first use, after the arguments are checked: validate --scope user needs no repository.
  let top: string | null | undefined;
  const w: Where = { get project() { return top === undefined ? (top = projectTop()) : top; }, env: process.env };
  const scope = values.scope ?? 'project';
  const takesScope = sub === 'validate' || sub === 'preview' || sub === 'save' || sub === 'delete';
  if (extra.length || (sub === 'list' || sub === 'catalog') !== (arg === undefined) || (values.scope !== undefined && !takesScope) || (values.expect !== undefined) !== (sub === 'save' || sub === 'delete')) throw new BadInput(USAGE);
  if (scope !== 'user' && scope !== 'project') throw new BadInput(USAGE);
  // Template text is the repository's: escaped on its way to the terminal.
  const print = (json: unknown, lines: string[]) => out(values.json ? printableJson(json) : lines.map((l) => escaped(l)).join('\n'));
  switch (sub) {
    case 'list': {
      let shipped: Found[], unread: { id: string; layer: FlowLayer; file: string; error: string }[] = [];
      // One entry stands for the extensions where their records cannot be read, so the other flows still list.
      try { shipped = extensionFiles(w); } catch (e) {
        shipped = [];
        unread = [{ id: 'extensions', layer: 'extension', file: join(stateFolder(w.env), 'extensions', 'extensions.json'), error: (e as Error).message }];
      }
      const listed = [...[...templateFiles(w), ...shipped].map((f) => {
        try { const { template, planHash } = load(f, w); return { id: f.id, name: template.name, layer: f.layer, file: f.file, planHash, steps: template.steps.map(({ id, kind }) => ({ id, kind })) }; } catch (e) { return { id: f.id, layer: f.layer, file: f.file, error: (e as Error).message }; }
      }), ...unread];
      const chains = chainFiles(w).map((f) => {
        try { const c = loadChain(f, ownerOf(w)); return { id: f.id, name: c.name, layer: f.layer, file: f.file, chain: c.chain }; } catch (e) { return { id: f.id, layer: f.layer, file: f.file, error: (e as Error).message }; }
      });
      print({ templates: listed, chains }, listed.length || chains.length ? [...listed, ...chains].map((t) => `${t.id} (${t.layer})${'error' in t ? `: invalid: ${t.error}` : `: ${t.name}${'chain' in t ? `, chain of ${t.chain.join(', then ')}` : ''}`}`) : ['no flow templates']);
      return [...listed, ...chains].some((t) => 'error' in t) ? 1 : 0;
    }
    case 'catalog': {
      // Of an extension, the skills its flows name; those that do not load are left out, as list says why.
      let shipped: string[] = [];
      try { shipped = extensionFiles(w).flatMap((f) => { try { return stepSkillsOf(load(f, w).template.steps); } catch { return []; } }); } catch { /* the records cannot be read */ }
      const skills = [...resolvableSkills({ ...(w.project === null ? {} : { projectRoot: w.project }), env: w.env }), ...[...new Set(shipped)].sort().map((name) => ({ name, layer: 'extension' as const }))];
      // A run refuses a script that reads an agent's output (packages/watcher/src/runs/plan.mts).
      const scripts = STATIC_SCRIPT_IDS.filter((id) => STATIC_SCRIPTS[id].context !== 'agent-output').map((id) => ({ id, writeAccess: STATIC_SCRIPTS[id].requiredWriteAccess, watcherSafe: STATIC_SCRIPTS[id].watcherSafe }));
      // An instruction file that cannot be read as a step would read it is left out.
      const instructions = flowFolders(w).flatMap(({ layer, folder }) => instructionNames(folder).flatMap((file) => {
        try { return [{ file, layer, sha256: readInstructionFile(file, instructionFolder(layer, folder, w)).sha256 }]; } catch (e) { if (e instanceof FlowValidationError) return []; throw e; }
      }));
      // Each variable a step's placeholders may name, with its class: a safe one is checked against its pattern when filled; an untrusted
      // one reaches a worker's text only as data.
      const variables = [...RUN_VARIABLES, ...STEP_VARIABLE_FIELDS.map((f) => `steps.<id>.${f}`)].map((name) => ({ name, class: variableOf(name.replace('<id>', 'id'))?.untrusted ? 'untrusted' : 'safe' }));
      print({ skills, scripts, modelRoles: MODEL_ROLES, instructions, variables }, [...skills.map((s) => `skill ${s.name} (${s.layer})`), ...scripts.map((s) => `script ${s.id} (${s.writeAccess}${s.watcherSafe ? ', watcher-safe' : ''})`), ...instructions.map((i) => `instruction ${i.file} (${i.layer})`), `model roles: ${MODEL_ROLES.join(', ')}`, `variables: ${variables.map((v) => `{{${v.name}}}${v.class === 'untrusted' ? ' (untrusted)' : ''}`).join(', ')}`]);
      return 0;
    }
    case 'show': {
      const chained = chainFile(arg as string, w);
      if (chained !== undefined) {
        const chain = readChain(chained), planHash = planHashOf(chain), usedBy = usesOf(chained.id, chained.layer, w);
        // A chain whose link is gone is shown with why, so it can be repaired.
        let error: string | null = null;
        try { checkLinks(chain, ownerOf(w)); } catch (e) { error = (e as Error).message; }
        print({ id: chained.id, layer: chained.layer, file: chained.file, planHash, chain, error, usedBy }, [`${chained.id} (${chained.layer}): ${chain.name}`, chain.description, `file ${chained.file}`, `planHash ${planHash}`, ...chain.chain.map((link, i) => `${i + 1}. ${link}`), ...(error === null ? [] : [`invalid: ${error}`]), ...usedText(usedBy)]);
        return 0;
      }
      const f = findFlow(arg as string, w);
      const { template, planHash } = load(f, w);
      // A template takes no points: the ext steps a run here takes come from the config, whichever template runs.
      const ext = extensionChecks(resolveConfig(w.project === null ? { project: null, skipProject: true, env: w.env } : { project: w.project, env: w.env }).flow.points, w.env);
      const usedBy = usesOf(f.id, f.layer, w);
      print({ id: f.id, layer: f.layer, file: f.file, planHash, template, extensionChecks: ext, usedBy }, [`${f.id} (${f.layer}): ${template.name}`, template.description, `file ${f.file}`, `planHash ${planHash}`, `entry ${template.entry}`, ...placedSteps(template.steps).map(({ at, step: s }) => `- ${at}: ${s.kind}${'role' in s && s.role ? `, ${s.role}` : ''}${isAgentStep(s) || s.kind === 'merge' ? runsOn(s) : ''}${'transitions' in s ? ` -> ${Object.entries(s.transitions).map(([k, v]) => `${k} ${v}`).join(', ')}` : ` (${s.outcome})`}`), ...ext.map((c) => `check ${c.point}: ext ${c.extension}/${c.check} (${c.layer})${c.why === null ? '' : `: runs nothing, ${c.why}`}`), ...usedText(usedBy)]);
      return 0;
    }
    case 'resolve': {
      const { template, layer, instructions: read } = loadFlowById(arg as string, { ...w, instructions: true });
      const instructions = read.map((i) => ({ step: i.step, file: i.file, layer, path: i.path, sha256: i.sha256 }));
      const steps = placedSteps(template.steps).flatMap(({ at, step: s }) => {
        // An instruction step follows its text alone: it has no skill.
        if (s.kind !== 'skill' && s.kind !== 'merge') return [];
        const r = resolveStepSkill(s.skill, { ...(w.project === null ? {} : { projectRoot: w.project }), env: w.env });
        return [{ step: at, skill: r.skill, layer: r.layer, path: r.path, sha256: r.sha256 }];
      });
      print({ id: template.id, steps, instructions }, [...steps.map((s) => `${s.step}: ${s.skill} (${s.layer}) ${s.path}`), ...instructions.map((i) => `${i.step}: instruction ${i.file} (${i.layer}) ${i.path}`)]);
      return 0;
    }
    case 'validate': case 'preview': case 'save': {
      const expected = values.expect === undefined || values.expect === 'none' ? null : values.expect;
      if (expected !== null && !/^[0-9a-f]{64}$/.test(expected)) throw new BadInput('--expect: a planHash (64 hex characters) or none');
      const fromStdin = arg === '-';
      const file = fromStdin ? '<stdin>' : resolve(arg as string);
      const raw = draft = fromStdin ? readBoundedJson(0, '<stdin>') : readTemplateFile(file);
      if (isChain(raw)) {
        if (sub === 'preview') throw new FlowValidationError('a flow chain has no preview: validate checks it');
        const chain = validateChain(raw, 'user');
        if (scope !== 'user') throw new FlowValidationError(`flow chain ${chain.id}: only the user folder holds a chain (--scope user)`);
        checkLinks(chain, ownerOf(w));
        const planHash = planHashOf(chain);
        if (sub === 'validate') {
          print({ valid: true, id: chain.id, scope, planHash }, [`${chain.id}: valid for the user folder, planHash ${planHash}`]);
          return 0;
        }
        const to = target(chain.id, scope, w, CHAIN_SUFFIX);
        // Checked before the folder is made, as a template's save checks it.
        const before = savedPlanHash(to.file, to.folder);
        if (before !== expected) throw new FlowPlanHashMismatchError(expected, before);
        mkdirSync(to.folder, { recursive: true, mode: 0o700 });
        const saved = saveFlowChain(to.file, chain, { expectedPlanHash: expected, rootDir: to.folder });
        print({ id: to.id, ...saved }, [`${to.id} saved to ${saved.file}`, `planHash ${saved.previousPlanHash ?? 'none'} -> ${saved.planHash}`]);
        return 0;
      }
      // A run of an id both have would start the chain, so no template takes a chain's.
      const taken = (raw as { id?: unknown } | null)?.id;
      if (chainFiles(ownerOf(w)).some((c) => c.id === taken)) throw new FlowValidationError(`flow template ${String(taken)}: a flow chain has this id`);
      if (sub === 'validate') {
        const template = validateFlowTemplate(raw, checks(scope, w));
        // The files a step names are read from the scope's folder, which a template that names none needs not have.
        if (instructionFilesOf(template.steps).length) readInstructionFiles(template, instructionFolder(scope, target(template.id, scope, w).folder, w));
        const planHash = planHashOf(template);
        print({ valid: true, id: template.id, scope, planHash }, [`${template.id}: valid for the ${scope} folder, planHash ${planHash}`]);
        return 0;
      }
      const to = target(idIn(raw, file), scope, w);
      if (sub === 'preview') {
        const p = previewFlowTemplate(raw, { ...checks(scope, w), file: to.file, rootDir: rootOf(to, w) });
        const { template: _, ...rest } = p;
        print({ id: to.id, file: to.file, ...rest }, [`${to.id} -> ${to.file}`, `planHash ${p.previousPlanHash ?? 'none'} -> ${p.nextPlanHash}${p.changed ? '' : ' (unchanged)'}`, ...(['stepsAdded', 'stepsRemoved', 'stepsChanged'] as const).filter((k) => p[k].length).map((k) => `${k}: ${p[k].join(', ')}`)]);
        return 0;
      }
      // Checked before a folder is made, so a refused save leaves nothing behind; the save checks the planHash again under its lock.
      const previewed = previewFlowTemplate(raw, { ...checks(scope, w), file: to.file, rootDir: rootOf(to, w) });
      readInstructionFiles(previewed.template, instructionFolder(scope, to.folder, w));
      const before = previewed.previousPlanHash;
      if (before !== expected) throw Object.assign(new FlowPlanHashMismatchError(expected, before), { message: `${to.file}: planHash mismatch: ${before ?? 'no template'}, expected ${expected ?? 'none'}` });
      // A project save makes .cedarloom and flows itself, a segment at a time, from the repository top.
      if (scope === 'user') mkdirSync(to.folder, { recursive: true, mode: 0o700 });
      const saved = saveFlowTemplate(to.file, raw, { ...checks(scope, w), expectedPlanHash: expected, rootDir: rootOf(to, w) });
      print({ id: to.id, file: saved.file, previousPlanHash: saved.previousPlanHash, planHash: saved.planHash }, [`${to.id} saved to ${saved.file}`, `planHash ${saved.previousPlanHash ?? 'none'} -> ${saved.planHash}`]);
      return 0;
    }
    case 'delete': {
      if (!/^[0-9a-f]{64}$/.test(values.expect as string)) throw new BadInput('--expect: the planHash (64 hex characters) of the template to delete');
      if (!TEMPLATE_ID.test(arg as string)) throw new BadInput(`${arg as string}: not a flow template id`);
      const to = target(arg as string, scope, w, scope === 'user' && chainFile(arg as string, w) !== undefined ? CHAIN_SUFFIX : SUFFIX);
      if (scope === 'project' && !existsSync(to.file) && chainFile(to.id, w) !== undefined) throw new FlowValidationError(`flow chain ${to.id}: only the user folder holds a chain (--scope user)`);
      const usedBy = usesOf(to.id, scope, w);
      if (!values.json && usedText(usedBy).length) print(null, usedText(usedBy));
      const deleted = deleteFlowTemplate(to.file, { layer: scope, expectedPlanHash: values.expect as string, rootDir: rootOf(to, w) });
      print({ id: to.id, scope, file: deleted.file, deletedPlanHash: deleted.deletedPlanHash, usedBy }, [`${to.id} deleted from ${deleted.file}`, `planHash ${deleted.deletedPlanHash}`]);
      return 0;
    }
    default: throw new BadInput(USAGE);
  }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = main(process.argv.slice(2), (text) => console.log(text));
  } catch (e) {
    const { code, path } = e as NodeJS.ErrnoException, reason = escaped(code === 'ENOENT' && path !== undefined ? `${path}: no such file` : (e as Error).message.split('\n')[0] ?? '');
    const wrongArguments = e instanceof BadInput || code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' || code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE' || code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL';
    const error = wrongArguments ? undefined : codeOf(e, reason, ...process.argv.slice(2, 4));
    report(error ? new Failure(reason, error) : e, wrongArguments);
    console.error(reason);
    process.exitCode = wrongArguments ? 2 : 1;
  }
}
