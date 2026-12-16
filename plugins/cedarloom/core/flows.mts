// Where flow templates live (docs/decisions/0013-flow-templates-and-run-journal.md), and `cedarloom flow` on them through core/flow.mts.
// Builtin templates: the workflow skill's assets/flows/<name>.flow.json, id builtin/<name>. User templates: <user folder>/flows/<id>.flow.json
// ($XDG_CONFIG_HOME/cedarloom/flows). Project templates: <repository top>/.cedarloom/flows/<id>.flow.json. An id in both the project and
// the user folder is the project's. A project template is checked tighten-only against the user and local config's flow.gates.
// Usage: node core/flows.mts list [--json]
//        node core/flows.mts show <id> [--json]
//        node core/flows.mts validate <file> [--scope user|project] [--json]
//        node core/flows.mts resolve <id> [--json]
//        node core/flows.mts preview <file> [--scope user|project] [--json]
//        node core/flows.mts save <file> --expect <planHash|none> [--scope user|project] [--json]
// validate, preview and save read the template from <file> and check it for the scope (project by default); preview and save compare it
// with the template of its id in that scope's folder, and save writes it there only while that template's planHash is --expect (none:
// no template yet). Run in the repository: the project folder is the top of the current folder's git repository. Exit 0 ok, 1 an invalid
// template, an unknown id, a stale --expect or a failed read or write, 2 bad input.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { projectFolder, resolveConfig } from './config.mts';
import { type Flow, type FlowLayer, type FlowTemplate, loadFlowTemplate, MAX_FLOW_BYTES, planHashOf, previewFlowTemplate, saveFlowTemplate, validateFlowTemplate } from './flow.mts';
import { hookFreeGit } from './git.mts';
import { help } from './help.mts';
import { resolveStepSkill } from './skill-resolve.mts';
import { userFolder } from './state.mts';
import { escaped, printableJson } from '../watcher/policy.mjs';

const BUILTIN_FLOWS = fileURLToPath(new URL('../skills/workflow/assets/flows', import.meta.url));
const SUFFIX = '.flow.json';
const USAGE = 'usage: node core/flows.mts list|show <id>|validate <file>|resolve <id>|preview <file>|save <file> --expect <planHash|none> [--scope user|project] [--json]';

class BadInput extends Error {}

type Where = { project: string | null; env: NodeJS.ProcessEnv };
type Found = { id: string; layer: FlowLayer; file: string; folder: string };

// The top of the current folder's git repository, or null outside one.
function projectTop(): string | null {
  try { return hookFreeGit(process.cwd())('rev-parse', '--show-toplevel').trim() || null; } catch { return null; }
}

// Each layer's folder, the project's only in a repository.
function flowFolders(w: Where): { layer: FlowLayer; folder: string }[] {
  return [
    { layer: 'builtin' as const, folder: BUILTIN_FLOWS },
    { layer: 'user' as const, folder: join(userFolder(w.env), 'flows') },
    ...(w.project === null ? [] : [{ layer: 'project' as const, folder: join(w.project, '.cedarloom', 'flows') }]),
  ];
}

// The template id a file name in a layer's folder stands for.
const idOf = (layer: FlowLayer, name: string) => (layer === 'builtin' ? `builtin/${name.slice(0, -SUFFIX.length)}` : name.slice(0, -SUFFIX.length));

// Every template file of every layer, the project's last; a missing folder holds none.
function templateFiles(w: Where): Found[] {
  return flowFolders(w).flatMap(({ layer, folder }) => {
    let names: string[];
    try { names = readdirSync(folder).filter((n) => n.endsWith(SUFFIX)).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
    return names.map((n) => ({ id: idOf(layer, n), layer, file: join(folder, n), folder }));
  });
}

// The user and local config's flow, the floor a project template may only tighten.
const floorOf = (w: Where): Flow => resolveConfig({ project: w.project ?? '.', skipProject: true, env: w.env }).flow;
// A project template runs at the watcher's points, so it is held to their rule too: no command beyond a watcher-safe script.
const checks = (layer: FlowLayer, w: Where) => ({ layer, ...(layer === 'project' ? { baseFloor: floorOf(w), watcherContext: true } : {}) });

// A template file loaded and checked for its layer; its id must be the one its file name gives. A builtin one is the plugin's install,
// trusted as the plugin is: its folder may belong to another account (a system-wide install), which the folder checks would refuse.
function load(f: Found, w: Where): { template: FlowTemplate; planHash: string } {
  const loaded = f.layer === 'builtin' ? validateFlowTemplate(readTemplateFile(f.file), { layer: 'builtin' }) : null;
  const { template, planHash } = loaded === null ? loadFlowTemplate(f.file, { ...checks(f.layer, w), rootDir: f.folder }) : { template: loaded, planHash: planHashOf(loaded) };
  if (template.id !== f.id) throw new Error(`${f.file}: its id ${template.id} is not ${f.id}, the id its file name gives`);
  return { template, planHash };
}

// The template of id: a builtin/ id from the builtin folder, any other the project's, else the user's.
function findFlow(id: string, w: Where): Found {
  const found = templateFiles(w).filter((f) => f.id === id).at(-1);
  if (!found) throw new Error(`flow template ${id}: not found`);
  return found;
}

// The file of id in scope's folder, where save writes it. The project's .cedarloom and flows may not be links (projectFolder): a cloned
// repository would send the write out of it. The user folder is the user's own, so a link there (a dotfiles manager) is followed.
function target(id: string, scope: 'user' | 'project', w: Where): Found {
  if (scope === 'project' && w.project === null) throw new BadInput('--scope project: the current folder is in no git repository');
  const folder = scope === 'project' ? projectFolder(w.project as string, 'flows') : join(userFolder(w.env), 'flows');
  if (id.startsWith('builtin/')) throw new Error(`flow template ${id}: builtin templates are read-only`);
  return { id, layer: scope, file: join(folder, `${id}${SUFFIX}`), folder };
}

function readTemplateFile(file: string): unknown {
  const text = readFileSync(file, 'utf8');
  if (Buffer.byteLength(text) > MAX_FLOW_BYTES) throw new Error(`${file}: exceeds ${MAX_FLOW_BYTES} byte limit`);
  try { return JSON.parse(text); } catch (e) { throw new Error(`${file}: invalid JSON (${(e as Error).message})`); }
}

function idIn(raw: unknown, file: string): string {
  const id = (raw as { id?: unknown } | null)?.id;
  if (typeof id !== 'string') throw new Error(`${file}: flow.id: invalid template id`);
  return id;
}

function main(argv: string[], out: (text: string) => void): number {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { json: { type: 'boolean', default: false }, scope: { type: 'string' }, expect: { type: 'string' } } });
  const [sub, arg, ...extra] = positionals;
  const w: Where = { project: projectTop(), env: process.env };
  const scope = values.scope ?? 'project';
  const takesFile = sub === 'validate' || sub === 'preview' || sub === 'save';
  if (extra.length || (sub === 'list') !== (arg === undefined) || (values.scope !== undefined && !takesFile) || (values.expect !== undefined) !== (sub === 'save')) throw new BadInput(USAGE);
  if (scope !== 'user' && scope !== 'project') throw new BadInput(USAGE);
  // Template text is the repository's: escaped on its way to the terminal.
  const print = (json: unknown, lines: string[]) => out(values.json ? printableJson(json) : lines.map((l) => escaped(l)).join('\n'));
  switch (sub) {
    case 'list': {
      const listed = templateFiles(w).map((f) => {
        try { const { template, planHash } = load(f, w); return { id: f.id, name: template.name, layer: f.layer, file: f.file, planHash }; } catch (e) { return { id: f.id, layer: f.layer, file: f.file, error: (e as Error).message }; }
      });
      print({ templates: listed }, listed.length ? listed.map((t) => `${t.id} (${t.layer})${'error' in t ? `: invalid: ${t.error}` : `: ${t.name}`}`) : ['no flow templates']);
      return listed.some((t) => 'error' in t) ? 1 : 0;
    }
    case 'show': {
      const f = findFlow(arg as string, w);
      const { template, planHash } = load(f, w);
      print({ id: f.id, layer: f.layer, file: f.file, planHash, template }, [`${f.id} (${f.layer}): ${template.name}`, template.description, `file ${f.file}`, `planHash ${planHash}`, `entry ${template.entry}`, ...template.steps.map((s) => `- ${s.id}: ${s.kind}${'role' in s && s.role ? `, ${s.role}` : ''}${'transitions' in s ? ` -> ${Object.entries(s.transitions).map(([k, v]) => `${k} ${v}`).join(', ')}` : ` (${s.outcome})`}`)]);
      return 0;
    }
    case 'resolve': {
      const f = findFlow(arg as string, w);
      const { template } = load(f, w);
      const steps = template.steps.flatMap((s) => {
        if (s.kind !== 'agent') return [];
        const r = resolveStepSkill(s.skill, { ...(w.project === null ? {} : { projectRoot: w.project }), env: w.env });
        return [{ step: s.id, skill: r.skill, layer: r.layer, path: r.path, sha256: r.sha256 }];
      });
      print({ id: f.id, steps }, steps.map((s) => `${s.step}: ${s.skill} (${s.layer}) ${s.path}`));
      return 0;
    }
    case 'validate': case 'preview': case 'save': {
      const expected = values.expect === undefined || values.expect === 'none' ? null : values.expect;
      if (expected !== null && !/^[0-9a-f]{64}$/.test(expected)) throw new BadInput('--expect: a planHash (64 hex characters) or none');
      const file = resolve(arg as string);
      const raw = readTemplateFile(file);
      if (sub === 'validate') {
        const template = validateFlowTemplate(raw, checks(scope, w));
        const planHash = planHashOf(template);
        print({ valid: true, id: template.id, scope, planHash }, [`${template.id}: valid for the ${scope} folder, planHash ${planHash}`]);
        return 0;
      }
      const to = target(idIn(raw, file), scope, w);
      if (sub === 'preview') {
        const p = previewFlowTemplate(raw, { ...checks(scope, w), file: to.file, rootDir: to.folder });
        const { template: _, ...rest } = p;
        print({ id: to.id, file: to.file, ...rest }, [`${to.id} -> ${to.file}`, `planHash ${p.previousPlanHash ?? 'none'} -> ${p.nextPlanHash}${p.changed ? '' : ' (unchanged)'}`, ...(['stepsAdded', 'stepsRemoved', 'stepsChanged'] as const).filter((k) => p[k].length).map((k) => `${k}: ${p[k].join(', ')}`)]);
        return 0;
      }
      // Checked before the folder is made, so a refused save leaves nothing behind; a missing folder holds no template yet.
      validateFlowTemplate(raw, checks(scope, w));
      if (!existsSync(to.folder)) {
        if (expected !== null) throw new Error(`${to.file}: planHash mismatch: no template yet, expected ${expected}`);
        mkdirSync(to.folder, { recursive: true, mode: 0o700 });
        if (scope === 'project') projectFolder(w.project as string, 'flows');
      }
      const saved = saveFlowTemplate(to.file, raw, { ...checks(scope, w), expectedPlanHash: expected, rootDir: to.folder });
      print({ id: to.id, file: saved.file, previousPlanHash: saved.previousPlanHash, planHash: saved.planHash }, [`${to.id} saved to ${saved.file}`, `planHash ${saved.previousPlanHash ?? 'none'} -> ${saved.planHash}`]);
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
    const code = (e as { code?: unknown }).code;
    console.error(escaped((e as Error).message.split('\n')[0] ?? ''));
    process.exitCode = e instanceof BadInput || code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' || code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE' || code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL' ? 2 : 1;
  }
}
