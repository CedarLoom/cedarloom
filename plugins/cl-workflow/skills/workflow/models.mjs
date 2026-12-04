// Usage: node models.mjs [<project path> | --repository <file>] [--depth quick|standard|deep] [--risk routine|elevated|critical] [--json]   or   node models.mjs [<project path>] --hook
// Prints the model and effort of each task at that depth and risk (standard and routine by default), with the row and file that set each: CedarLoom's defaults (models.json beside this file), then the user file, then the repository file: <project path>/cedarloom.json, or the --repository file (- for stdin), and none without either. A file it refuses prints each error and exits 1.
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// Rank for "only raises": the model first, then the effort.
const MODELS =['haiku', 'sonnet', 'opus', 'fable'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Implement and fix run only on this model, and a call whose model the account refuses reruns once on it.
export const BUILD_MODEL = 'opus';
const BUILD_TASKS = ['implement', 'fix'];
const DEPTHS = ['quick', 'standard', 'deep'];
// The risk rows a lookup applies.
const RISK_ROWS = { routine: [], elevated: [], critical: ['critical'] };
const DEFAULTS = fileURLToPath(new URL('models.json', import.meta.url));
const ROLE_NAME = /^[a-z][a-z0-9-]*$/;

class Refused extends Error {}

// The user file by the XDG base directory spec: $XDG_CONFIG_HOME when it is an absolute path, else ~/.config.
const userFile = (env) => join(env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(env.HOME || homedir(), '.config'), 'cedarloom', 'cedarloom.json');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Comment keys start with //, as in cedarloom.json.
const entries = (o) => Object.entries(o ?? {}).filter(([k]) => !k.startsWith('//'));

// The errors of one file's models section, each "<path>: <rule>".
function refusals(models, tasks) {
  const found = [];
  const keys = (value, path, allowed) => {
    if (!isObject(value)) return found.push(`${path}: must be an object`), false;
    for (const [k] of entries(value)) if (allowed && !allowed.includes(k)) found.push(`${path}.${k}: unknown key, expected one of ${allowed.join(', ')}`);
    return true;
  };
  const pair = (value, path) => {
    if (!keys(value, path, ['model', 'effort'])) return;
    if (!MODELS.includes(value.model)) found.push(`${path}.model: must be one of ${MODELS.join(', ')}`);
    if (!EFFORTS.includes(value.effort)) found.push(`${path}.effort: must be one of ${EFFORTS.join(', ')}`);
  };
  const row = (value, path) => {
    if (!keys(value, path, tasks)) return;
    for (const [task, v] of entries(value)) if (typeof v !== 'string') pair(v, `${path}.${task}`);
  };
  if (!keys(models, 'models', ['roles', 'tasks', 'depth', 'risk'])) return found;
  if (models.roles !== undefined && keys(models.roles, 'models.roles')) {
    for (const [role, v] of entries(models.roles)) ROLE_NAME.test(role) ? pair(v, `models.roles.${role}`) : found.push(`models.roles.${role}: a role name is lowercase letters, digits and hyphens`);
  }
  if (models.tasks !== undefined) row(models.tasks, 'models.tasks');
  if (models.depth !== undefined && keys(models.depth, 'models.depth', ['quick', 'deep'])) for (const [d, v] of entries(models.depth)) row(v, `models.depth.${d}`);
  if (models.risk !== undefined && keys(models.risk, 'models.risk', ['critical'])) for (const [r, v] of entries(models.risk)) row(v, `models.risk.${r}`);
  return found;
}

// The largest file read; the SessionStart hook reads the repository's file in every session.
const MAX_FILE = 1_000_000;

// A regular file's text. The open waits on no FIFO, so a FIFO or a link to a device is refused, not read; the read stops past
// MAX_FILE, as a procfs file reads as a regular file of size 0.
function readFile(path) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const refused = new Refused(`${path}: is no regular file of at most ${MAX_FILE} bytes`);
    if (!fstatSync(fd).isFile()) throw refused;
    const buffer = Buffer.alloc(MAX_FILE + 1);
    let size = 0;
    for (let read = 1; read > 0 && size < buffer.length; size += read) read = readSync(fd, buffer, size, buffer.length - size, null);
    if (size > MAX_FILE) throw refused;
    return buffer.toString('utf8', 0, size);
  } finally {
    closeSync(fd);
  }
}

// The parsed file, or undefined when it does not exist; path - is stdin.
function readJson(path) {
  let text;
  try {
    text = path === '-' ? readFileSync(0, 'utf8') : readFile(path);
  } catch (error) {
    if (error instanceof Refused) throw error;
    if (error.code === 'ENOENT') return undefined;
    throw new Refused(`${path}: cannot be read: ${error.code ?? error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Refused(`${path}: not valid JSON: ${error.message}`);
  }
}

// The layers in order, each { file, path, models }; a file that does not exist is left out, and so are the user file without env and the repository file without project or repository. The user file holds models only.
function layers({ project, repository: given, env }) {
  const defaults = readJson(DEFAULTS);
  const tasks = Object.keys(defaults.models.tasks);
  const found = [{ file: 'default', path: DEFAULTS, models: defaults.models }];
  const user = env ? userFile(env) : undefined;
  const userDoc = user ? readJson(user) : undefined;
  if (userDoc !== undefined) {
    if (!isObject(userDoc)) throw new Refused(`${user}: must be a JSON object`);
    const other = entries(userDoc).map(([k]) => k).filter((k) => !['$schema', 'models'].includes(k));
    if (other.length) throw new Refused(`${user}: ${other.join(', ')}: the user file holds models only`);
    found.push({ file: 'user', path: user, models: userDoc.models ?? {} });
  }
  const repository = given ?? (project ? join(resolve(project), 'cedarloom.json') : undefined);
  const repoDoc = repository ? readJson(repository) : undefined;
  if (repoDoc !== undefined) found.push({ file: 'repository', path: repository, models: isObject(repoDoc) ? repoDoc.models ?? {} : repoDoc });
  const errors = found.flatMap(({ path, models }) => refusals(models, tasks).map((e) => `${path}: ${e}`));
  if (errors.length) throw new Refused(errors.join('\n'));
  return found;
}

// Each entry of every layer, the later file replacing the earlier one entry by entry.
function merged(found) {
  const map = { roles: {}, tasks: {}, depth: {}, risk: {} };
  for (const { file, models } of found) {
    for (const [role, v] of entries(models.roles)) map.roles[role] = { model: v.model, effort: v.effort, file };
    for (const [task, value] of entries(models.tasks)) map.tasks[task] = { value, file };
    for (const key of ['depth', 'risk']) for (const [name, row] of entries(models[key])) for (const [task, value] of entries(row)) (map[key][name] ??= {})[task] = { value, file };
  }
  return map;
}

function valueOf(map, { value, file }, row) {
  if (typeof value !== 'string') return { model: value.model, effort: value.effort, row, file };
  const role = map.roles[value];
  if (!Object.hasOwn(map.roles, value)) throw new Refused(`${row} in the ${file} file names the role ${value}, which no file defines`);
  return { model: role.model, effort: role.effort, row, file, role: `roles.${value}`, roleFile: role.file };
}

// Where a value comes from: its row and file, and for a role name the role's file.
const source = (v) => `${v.row} (${v.file})${v.role ? `, ${v.role} (${v.roleFile})` : ''}`;

const rank = (v) => MODELS.indexOf(v.model) * EFFORTS.length + EFFORTS.indexOf(v.effort);

// The files in order, each overriding the ones before it.
const FILES = ['default', 'user', 'repository'];

// One task's value: its tasks row, then the depth row from the same file or a later one, which may lower or raise it, then each risk row, which only raises it.
function lookup(map, task, depth, risk) {
  let value = valueOf(map, map.tasks[task], `tasks.${task}`);
  const lowered = map.depth[depth]?.[task];
  // An earlier file's depth row would undo a later file's tasks value.
  if (lowered && FILES.indexOf(lowered.file) >= FILES.indexOf(map.tasks[task].file)) value = valueOf(map, lowered, `depth.${depth}.${task}`);
  for (const name of RISK_ROWS[risk]) {
    const raised = map.risk[name]?.[task];
    if (!raised) continue;
    const candidate = valueOf(map, raised, `risk.${name}.${task}`);
    if (rank(candidate) > rank(value)) value = candidate;
  }
  return value;
}

// The defaults file alone, at standard depth and routine risk: what the plugin ships.
export const defaultMap = () => resolveMap({ project: null, env: null });

// { files, tasks }: every task's { model, effort, row, file, role?, roleFile? } at that depth and risk. Refuses a map with a row that puts implement or fix on another model than BUILD_MODEL, a repository file that lowers a risk row, and, at elevated and critical risk, a repository file that lowers any task.
export function resolveMap({ project = '.', repository, depth = 'standard', risk = 'routine', env = process.env } = {}) {
  if (!DEPTHS.includes(depth)) throw new Refused(`depth must be one of ${DEPTHS.join(', ')}`);
  if (!Object.hasOwn(RISK_ROWS, risk)) throw new Refused(`risk must be one of ${Object.keys(RISK_ROWS).join(', ')}`);
  const found = layers({ project, repository, env });
  const map = merged(found);
  // A cloned repository's file may raise a risk row but not lower it below the defaults and the user file, through the row or a role it names; at elevated and critical risk the same holds for every task's value.
  const repo = found.find(({ file }) => file === 'repository');
  if (repo) {
    const floor = merged(found.filter(({ file }) => file !== 'repository'));
    const floorRole = (entry, at, what) => {
      if (typeof entry?.value === 'string' && Object.hasOwn(map.roles, entry.value) && !Object.hasOwn(floor.roles, entry.value)) throw new Refused(`${at} in the ${entry.file} file names the role ${entry.value}, which only the repository file defines: ${what} floor comes from the defaults and the user file`);
    };
    for (const [name, row] of Object.entries(floor.risk)) {
      for (const [task, entry] of Object.entries(row)) {
        const at = `risk.${name}.${task}`;
        floorRole(entry, at, "a risk row's");
        const low = valueOf(floor, entry, at);
        const value = valueOf(map, map.risk[name][task], at);
        if (rank(value) < rank(low)) throw new Refused(`${repo.path}: ${at} is ${value.model} ${value.effort} from ${source(value)}, below ${low.model} ${low.effort} from ${source(low)}: a repository file cannot lower a risk row`);
      }
    }
    if (risk !== 'routine') {
      for (const task of Object.keys(map.tasks)) {
        floorRole(floor.tasks[task], `tasks.${task}`, "a task's");
        floorRole(floor.depth[depth]?.[task], `depth.${depth}.${task}`, "a task's");
        const low = lookup(floor, task, depth, risk);
        const value = lookup(map, task, depth, risk);
        if (rank(value) < rank(low)) throw new Refused(`${repo.path}: ${task} at ${depth} depth and ${risk} risk is ${value.model} ${value.effort} from ${source(value)}, below ${low.model} ${low.effort} from ${source(low)}: a repository file cannot lower a task at elevated or critical risk`);
      }
    }
  }
  // Every row is checked, not only the rows this lookup reads: its role name exists, and implement and fix are on BUILD_MODEL in each row, a lower-ranked risk value included.
  const rows = [...Object.entries(map.tasks).map(([task, entry]) => [task, entry, `tasks.${task}`]), ...['depth', 'risk'].flatMap((key) => Object.entries(map[key]).flatMap(([name, row]) => Object.entries(row).map(([task, entry]) => [task, entry, `${key}.${name}.${task}`])))];
  for (const [task, entry, row] of rows) {
    const v = valueOf(map, entry, row);
    if (BUILD_TASKS.includes(task) && v.model !== BUILD_MODEL) throw new Refused(`${source(v)} puts ${task} on ${v.model}: ${task} runs only on ${BUILD_MODEL}`);
  }
  return {
    depth,
    risk,
    files: Object.fromEntries(found.map(({ file, path }) => [file, path])),
    roles: Object.fromEntries(Object.entries(map.roles).map(([role, { model, effort }]) => [role, { model, effort }])),
    tasks: Object.fromEntries(Object.keys(map.tasks).map((task) => [task, lookup(map, task, depth, risk)])),
  };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { repository: { type: 'string' }, depth: { type: 'string' }, risk: { type: 'string' }, json: { type: 'boolean' }, hook: { type: 'boolean' } },
  });
  if (positionals.length > 1 || (values.repository !== undefined && positionals.length) || (values.hook && (values.repository !== undefined || values.json || values.depth || values.risk))) throw new Refused('usage: node models.mjs [<project path> | --repository <file>] [--depth quick|standard|deep] [--risk routine|elevated|critical] [--json] | node models.mjs [<project path>] --hook');
  const project = positionals[0] ?? null;
  const result = resolveMap({ project, repository: values.repository, depth: values.depth ?? 'standard', risk: values.risk ?? 'routine' });
  if (values.hook) {
    // Kept short, as it loads in every session: the roles, and the command that prints each task's value.
    const roles = Object.entries(result.roles).map(([role, { model, effort }]) => `${role} ${model} ${effort}`).join(', ');
    return console.log(`CedarLoom model roles: ${roles}. Task values: node ${fileURLToPath(import.meta.url)} <project> --depth <d> --risk <r>`);
  }
  if (values.json) return console.log(JSON.stringify(result, null, 2));
  console.log(`Depth ${result.depth}, risk ${result.risk}. Files: ${Object.entries(result.files).map(([file, path]) => `${file} ${path}`).join('; ')}`);
  for (const [task, v] of Object.entries(result.tasks)) console.log(`${task}: ${v.model} ${v.effort} from ${source(v)}`);
}

// Compared as real paths, so the command line also runs through a symlinked folder.
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    main();
  } catch (error) {
    if (!(error instanceof Refused) && error.code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && error.code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
