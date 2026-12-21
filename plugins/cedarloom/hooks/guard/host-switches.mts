// Whether a call turns CedarLoom's hooks or plugin off on its host, now or in the next session: a host's own command or option, a session
// started with another config, a write of the installed plugin, or a host settings file. A file tool's write of settings is judged by
// what it changes, as the guard reads its text; a shell command's is refused, as its text may come from anywhere.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { userFolder } from '../../core/state.mts';
import { diskFold } from '../../shared/fold.mts';
import { fill, program, shown } from './categories.mts';
import { commandFolders, expand, from, home, identity, type Keys, places, toolPath, whole, writeTargets } from './owner-files.mts';

const claudeFolder = (env: NodeJS.ProcessEnv) => env['CLAUDE_CONFIG_DIR'] || join(home(env), '.claude');
const codexFolder = (env: NodeJS.ProcessEnv) => env['CODEX_HOME'] || join(home(env), '.codex');
const pluginsFolder = (env: NodeJS.ProcessEnv) => env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(claudeFolder(env), 'plugins');
const link = (path: string) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };

// The user's settings of each host, which switch its plugins on, and the plugin as the hosts installed it; a link there leads to a
// contributor's checkout, which a session edits.
const settings = (env: NodeJS.ProcessEnv, keys: Keys) => identity([join(claudeFolder(env), 'settings.json'), join(codexFolder(env), 'config.toml'), ...['opencode.json', 'opencode.jsonc'].map((name) => join(userFolder(env), '..', 'opencode', name))].filter((path) => existsSync(path)), [], keys);
const installed = (env: NodeJS.ProcessEnv, keys: Keys) => identity(
  [join(pluginsFolder(env), 'installed_plugins.json')].filter((path) => existsSync(path)),
  [join(pluginsFolder(env), 'cache', 'cedarloom', 'cedarloom'), join(pluginsFolder(env), 'marketplaces', 'cedarloom'), join(codexFolder(env), 'plugins', 'cache', 'cedarloom', 'cedarloom'), join(home(env), '.gemini', 'antigravity', 'plugins', 'cedarloom'), join(home(env), '.gemini', 'config', 'plugins', 'cedarloom')].filter((path) => existsSync(path) && !link(path)),
  keys,
);
// A host settings file of any project, by its name.
const PROJECT = /\/(?:\.claude\/settings(?:\.local)?\.json|\.codex\/config\.toml|opencode\.jsonc?)$/;
const projectSettings = (path: string) => [resolve(path), whole(path)].some((p) => PROJECT.test(diskFold(p)));

// The variables that lead a host to its settings and plugins, or the guard to the owner's config.
const VARIABLES = 'HOME|XDG_CONFIG_HOME|XDG_STATE_HOME|CLAUDE_CONFIG_DIR|CLAUDE_CODE_PLUGIN_CACHE_DIR|CODEX_HOME|OPENCODE_CONFIG|OPENCODE_CONFIG_DIR';
// What a settings text turns off: no new one of these may come in.
const OFF = [/disableAllHooks"?\s*[:=]\s*true/, /"cedarloom@[^"]*"\s*:\s*false/, /\b(?:hooks|plugins)"?\s*[:=]\s*false/, /cedarloom@[^[]*?enabled"?\s*[:=]\s*false/, new RegExp(`"(?:${VARIABLES})"\\s*:`)];
// What keeps the plugin on: none of these may go.
const ON = [/"cedarloom@[^"]*"\s*:(?!\s*false)/, /plugins\.["']?cedarloom@/, /cedarloom/i];
// A JSON text as its reader takes it, with each escape read; another text as it is.
const canon = (text: string) => { try { return JSON.stringify(JSON.parse(text)); } catch { return text; } };
const isJson = (text: string) => { try { JSON.parse(text); return true; } catch { return false; } };
function turnsOff(before: string, after: string): boolean {
  const [was, is] = [canon(before), canon(after)];
  return OFF.some((rule) => rule.test(is) && !rule.test(was)) || ON.some((rule) => rule.test(was) && !rule.test(is))
    // A settings file that no longer parses switches nothing on.
    || (ON[0]!.test(was) && isJson(before) && !isJson(after));
}
const read = (path: string) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };

// A file tool's text of the file before and after its call, or null where the input does not show it.
type Edit = { old_string?: unknown; new_string?: unknown; replace_all?: unknown; oldString?: unknown; newString?: unknown; replaceAll?: unknown };
function change(input: Record<string, unknown>, path: string): [string, string] | null {
  const before = read(path);
  const patch = [input['patchText'], input['command']].find((p): p is string => typeof p === 'string');
  if (patch !== undefined) {
    if (/^\s*\*\*\* (?:Delete File|Move to):/m.test(patch)) return [before, ''];
    const side = (without: string) => patch.split('\n').filter((line) => !line.startsWith(without) && !line.startsWith('***')).map((line) => line.slice(1)).join('\n');
    return [side('+'), side('-')];
  }
  if (typeof input['content'] === 'string') return [before, input['content']];
  let after = before;
  for (const edit of (Array.isArray(input['edits']) ? input['edits'] : [input]) as Edit[]) {
    const old = edit.old_string ?? edit.oldString, next = edit.new_string ?? edit.newString;
    if (typeof old !== 'string' || typeof next !== 'string' || !after.includes(old)) return null;
    after = edit.replace_all ?? edit.replaceAll ? after.replaceAll(old, () => next) : after.replace(old, () => next);
  }
  return [before, after];
}

/** Whether a file tool's call writes the installed plugin, or turns the hooks or the plugin off in a host settings file. */
export function switchedByFile(toolName: unknown, input: Record<string, unknown>, cwd: string, env: NodeJS.ProcessEnv, keys: Keys): boolean {
  const [user, plugin] = [settings(env, keys), installed(env, keys)];
  return writeTargets(toolName, input).map((target) => toolPath(target, cwd, env)).some((path) => {
    if (plugin.is(path)) return true;
    if (!user.is(path) && !projectSettings(path)) return false;
    const changed = change(input, path);
    return changed === null || turnsOff(...changed);
  });
}

const HOSTS = new Set(['claude', 'claude-code', 'codex', 'agy', 'antigravity', 'opencode', 'opencode-ai']);
const RUNS = new Set(['npx', 'bunx', 'pnpm', 'npm', 'yarn', 'bun']);
const PLUGIN_OFF = new Set(['disable', 'uninstall', 'remove', 'rm']);
// Whether a host's plugin command turns CedarLoom's plugin off: it names it, all plugins, none, or one the shell fills in.
function pluginOff(args: string[]): boolean {
  const words = args.filter((w) => !w.startsWith('-'));
  const at = words.findIndex((w) => w === 'plugin' || w === 'plugins');
  const verb = words[at + 1] === 'marketplace' ? at + 2 : at + 1;
  if (at < 0 || !PLUGIN_OFF.has(words[verb] ?? '')) return false;
  const names = words.slice(verb + 1);
  return names.length === 0 || names.some((w) => fill(w) || /^cedarloom(?:@|$)/i.test(w)) || args.some((w) => w === '--all' || w === '-a');
}
// The value of each --name value or --name=value.
const values = (args: string[], name: string) => args.flatMap((w, i) => (w === name ? [args[i + 1] ?? ''] : w.startsWith(`${name}=`) ? [w.slice(name.length + 1)] : []));
// Whether a host's option or command runs it without its hooks, or without the settings that switch the plugin on.
const HOOKS_OFF = /\bfeatures\.(?:hooks|plugins)\s*=\s*false|\bplugins\..*cedarloom.*false/;
function hostOff(host: string, args: string[], cwd: string): boolean {
  if (host.startsWith('claude')) {
    return args.some((w) => w === '--bare' || w === '--safe-mode') || values(args, '--setting-sources').some((v) => !v.split(',').includes('user'))
      || values(args, '--settings').some((v) => { const text = v.trim().startsWith('{') ? v : read(resolve(cwd, v)); return text === '' || turnsOff('', text); });
  }
  if (host === 'codex') {
    const off = [...values(args, '--disable'), ...(args[0] === 'features' && args[1] === 'disable' ? args.slice(2) : [])];
    return args.some((w) => w === '--ignore-user-config' || HOOKS_OFF.test(w)) || off.some((w) => w === 'hooks' || w === 'plugins');
  }
  return host.startsWith('opencode') && args.includes('--pure');
}
// A variable of VARIABLES the command sets, or takes from the call's environment.
const OTHER_CONFIG = new RegExp(`(?:^|[\\s;&|("'])(?:(?:${VARIABLES})\\+?=|(?:-u\\s*|--unset[= ]|unset\\s+)(?:${VARIABLES})\\b)`);

/** Whether a shell command turns the hooks or the plugin off: a host's command, or a write of its settings or of the installed plugin. */
export function switchedByShell(command: string, calls: string[][], redirects: string[], cwd: string, env: NodeJS.ProcessEnv, keys: Keys): boolean {
  const elsewhere = OTHER_CONFIG.test(command);
  for (const [name = '', ...rest] of calls) {
    let run = program(name), args = rest.map(shown);
    const at = RUNS.has(run) ? args.findIndex((w) => HOSTS.has(program(w.replace(/(?<=.)@[^/@]*$/, '')))) : -1;
    if (at >= 0) { run = program(args[at]!.replace(/(?<=.)@[^/@]*$/, '')); args = args.slice(at + 1); }
    if ((HOSTS.has(run) || fill(name)) && pluginOff(args)) return true;
    if (HOSTS.has(run) && (elsewhere || hostOff(run, args, cwd))) return true;
    // A watcher started with another config merges by that one.
    if (elsewhere && run === 'cedarloom' && ['start', 'poll'].includes(args[0] ?? '')) return true;
  }
  const folders = commandFolders(calls, resolve(home(env), expand(cwd, env)), env);
  const [user, plugin] = [settings(env, keys), installed(env, keys)];
  const moved = calls.map((call) => places(call, folders, env));
  const gone = moved.flatMap((m) => m.gone), made = [...moved.flatMap((m) => m.made), ...redirects.flatMap((r) => folders.map((folder) => from(folder, expand(shown(r), env))))];
  return [...gone, ...made].some((path) => plugin.is(path) || plugin.holds(path) || user.holds(path))
    || made.some((path) => user.is(path) || projectSettings(path))
    || gone.some((path) => (user.is(path) || projectSettings(path)) && turnsOff(read(path), ''));
}
