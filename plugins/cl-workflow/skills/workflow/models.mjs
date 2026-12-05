// Usage: node models.mjs [<project path> | --repository <file>] [--json]   or   node models.mjs [<project path>] --hook
// Prints the model and effort of each role with the file that set it: CedarLoom's defaults (models.json beside this file), then the user file, then the repository file: <project path>/cedarloom.json, or the --repository file (- for stdin), and none without either. A file it refuses prints each error and exits 1.
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// Rank for "never lower": the model first, then the effort.
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const ROLES = ['build', 'review', 'light'];
const DEFAULTS = fileURLToPath(new URL('models.json', import.meta.url));

class Refused extends Error {}

// The user file by the XDG base directory spec: $XDG_CONFIG_HOME when it is an absolute path, else ~/.config.
const userFile = (env) => join(env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(env.HOME || homedir(), '.config'), 'cedarloom', 'cedarloom.json');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Comment keys start with //, as in cedarloom.json.
const entries = (o) => Object.entries(o ?? {}).filter(([k]) => !k.startsWith('//'));

// The errors of one file's models section, each "<path>: <rule>".
function refusals(models) {
  const found = [];
  const keys = (value, path, allowed) => {
    if (!isObject(value)) return found.push(`${path}: must be an object`), false;
    for (const [k] of entries(value)) if (!allowed.includes(k)) found.push(`${path}.${k}: unknown key, expected one of ${allowed.join(', ')}`);
    return true;
  };
  if (!keys(models, 'models', ROLES)) return found;
  for (const [role, value] of entries(models)) {
    const path = `models.${role}`;
    if (!ROLES.includes(role) || !keys(value, path, ['model', 'effort'])) continue;
    if (!MODELS.includes(value.model)) found.push(`${path}.model: must be one of ${MODELS.join(', ')}`);
    if (!EFFORTS.includes(value.effort)) found.push(`${path}.effort: must be one of ${EFFORTS.join(', ')}`);
  }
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

// The layers in order, each { file, path, models }; a file that does not exist is left out, and so are the user file without env and the repository file without project or repository. The user file holds models, and monitor for cl-monitor, only.
function layers({ project, repository: given, env }) {
  const found = [{ file: 'default', path: DEFAULTS, models: readJson(DEFAULTS).models }];
  const user = env ? userFile(env) : undefined;
  const userDoc = user ? readJson(user) : undefined;
  if (userDoc !== undefined) {
    if (!isObject(userDoc)) throw new Refused(`${user}: must be a JSON object`);
    // `monitor` belongs to the cl-monitor plugin, which reads it alone.
    const other = entries(userDoc).map(([k]) => k).filter((k) => !['$schema', 'models', 'monitor'].includes(k));
    if (other.length) throw new Refused(`${user}: ${other.join(', ')}: the user file holds models and monitor only`);
    found.push({ file: 'user', path: user, models: userDoc.models ?? {} });
  }
  const repository = given ?? (project ? join(resolve(project), 'cedarloom.json') : undefined);
  const repoDoc = repository ? readJson(repository) : undefined;
  if (repoDoc !== undefined) found.push({ file: 'repository', path: repository, models: isObject(repoDoc) ? repoDoc.models ?? {} : repoDoc });
  const errors = found.flatMap(({ path, models }) => refusals(models).map((e) => `${path}: ${e}`));
  if (errors.length) throw new Refused(errors.join('\n'));
  return found;
}

// Each role's { model, effort, file }, the later file replacing the earlier one role by role.
function merged(found) {
  const roles = {};
  for (const { file, models } of found) for (const [role, v] of entries(models)) roles[role] = { model: v.model, effort: v.effort, file };
  return roles;
}

const rank = (v) => MODELS.indexOf(v.model) * EFFORTS.length + EFFORTS.indexOf(v.effort);

// { files, roles }: every role's { model, effort, file }. Refuses a repository file that sets a role below the defaults and the user file: a cloned repository must not weaken a check or a worker.
export function resolveMap({ project = '.', repository, env = process.env } = {}) {
  const found = layers({ project, repository, env });
  const roles = merged(found);
  const repo = found.find(({ file }) => file === 'repository');
  if (repo) {
    const floor = merged(found.filter(({ file }) => file !== 'repository'));
    const low = ROLES.filter((role) => rank(roles[role]) < rank(floor[role])).map((role) => `models.${role} is ${roles[role].model} ${roles[role].effort}, below ${floor[role].model} ${floor[role].effort} from the ${floor[role].file} file`);
    if (low.length) throw new Refused(`${repo.path}: ${low.join('; ')}: a repository file cannot lower a role`);
  }
  return { files: Object.fromEntries(found.map(({ file, path }) => [file, path])), roles };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { repository: { type: 'string' }, json: { type: 'boolean' }, hook: { type: 'boolean' } },
  });
  if (positionals.length > 1 || (values.repository !== undefined && positionals.length) || (values.hook && (values.repository !== undefined || values.json))) throw new Refused('usage: node models.mjs [<project path> | --repository <file>] [--json] | node models.mjs [<project path>] --hook');
  const result = resolveMap({ project: positionals[0] ?? null, repository: values.repository });
  const pair = (role) => `${result.roles[role].model} ${result.roles[role].effort}`;
  // Kept short, as it loads in every session.
  if (values.hook) return console.log(`CedarLoom model roles: build ${pair('build')} (a session CedarLoom starts; yours runs on your model), review ${pair('review')} (effort high when critical), light ${pair('light')} (gather, research, recheck, docs).`);
  if (values.json) return console.log(JSON.stringify(result, null, 2));
  console.log(`Files: ${Object.entries(result.files).map(([file, path]) => `${file} ${path}`).join('; ')}`);
  for (const [role, v] of Object.entries(result.roles)) console.log(`${role}: ${v.model} ${v.effort} (${v.file})`);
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
