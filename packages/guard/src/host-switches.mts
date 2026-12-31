// Whether a call turns CedarLoom's hooks or plugin off on its host, now or in the next session: a host's own command or option, a session
// started with another config, a write of the installed plugin, or a host settings file. A file tool's write of settings is judged by
// what it changes, as the guard reads its text; a shell command's is refused, as its text may come from anywhere. So is a change of what
// the guard's hook starts from: PATH in Claude Code's settings and zsh's start file.
import { existsSync, lstatSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { type OpenCodePlugin, openCodePlugin } from '@cedarloom/hosts/agent/installs';
import { AGENTS, type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { ownerFiles, ownerFolders } from '@cedarloom/shared/state';
import { diskFold } from '@cedarloom/shared/fold';
import { json } from '@cedarloom/shared/jsonc';
import { fill, held, program, shown } from '@cedarloom/config/guard-names';
import type { RuleId } from '@cedarloom/config/guard-rules';
import { above, cdTarget, commandFolders, expand, from, home, identity, isFolder, keepsFolder, type Keys, lostFolder, patchFiles, places, readings, toolPath, whole, writeTargets } from './owner-files.mts';
import { refusedApi } from './opencode-api.mts';
import { IN_FOLDER } from './unwrap.mts';

const SWITCHES = AGENTS.map((agent) => HOSTS[agent].switches);
const link = (path: string) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };

// The user's settings of each host, which switch its plugins on, and the plugin as the hosts installed it. A link there leads to a
// contributor's checkout, which a session edits: linked judges the link itself, which it may not remove or replace.
const settingsFiles = (env: NodeJS.ProcessEnv) => SWITCHES.flatMap((s) => s.settings(env).filter((path) => s.unmade || existsSync(path)));
const settings = (env: NodeJS.ProcessEnv, keys: Keys) => identity(settingsFiles(env), [], keys);
const plugins = (env: NodeJS.ProcessEnv) => SWITCHES.flatMap((s) => s.plugins(env));
const lists = (env: NodeJS.ProcessEnv) => SWITCHES.flatMap((s) => s.lists(env));
const installed = (env: NodeJS.ProcessEnv, keys: Keys) => identity(lists(env).filter((path) => existsSync(path)), plugins(env).filter((path) => existsSync(path) && !link(path)), keys);
// A path's own keys where its last name is not followed.
const entry = (path: string, keys: Keys) => keys(dirname(path)).map((key) => `${key}/${diskFold(basename(path))}`);
function linked(env: NodeJS.ProcessEnv, keys: Keys): (path: string) => boolean {
  const links = plugins(env).filter(link).flatMap((path) => entry(path, keys));
  return (path) => links.length > 0 && (entry(path, keys).some((key) => links.includes(key)) || keys(path).some((key) => links.some((l) => l.startsWith(`${key}/`))));
}
// What zsh reads before each command it is given, its compiled form too: Codex starts its hooks through the user's shell, and no other start
// file of zsh, bash or fish ends a hook there.
const startFiles = (env: NodeJS.ProcessEnv) => [home(env), env['ZDOTDIR'] || home(env)].flatMap((folder) => ['.zshenv', '.zshenv.zwc'].map((name) => join(folder, name)));
const device = (path: string) => { try { return !statSync(path).isFile(); } catch { return false; } };
// A path and each one its links lead to, a relative one from the real folder that holds it.
const chain = (path: string, hops = 40): string[] => (hops && link(path) ? [path, ...chain(resolve(whole(dirname(path)), readlinkSync(path)), hops - 1)] : [path]);
function startFile(env: NodeJS.ProcessEnv, keys: Keys) {
  // Of one linked to a device, as to /dev/null to switch it off, the links alone.
  const files = startFiles(env), file = identity(files.filter((path) => !device(path)), [], keys);
  const links = files.flatMap((path) => chain(path)).filter((path) => link(path) || !device(path)).flatMap((path) => entry(path, keys));
  return {
    is: (path: string) => file.is(path) || entry(path, keys).some((key) => links.includes(key)),
    holds: (path: string) => file.holds(path) || keys(path).some((key) => links.some((l) => l.startsWith(`${key}/`))),
  };
}
// Whether a path makes or changes a plugin Claude Code loads without an install: any file in dev-mods, and in a skills folder the manifest that makes
// a skill a plugin, or in the user's a file of a skill that has one. tree: the path may stand for a whole folder, so one put into the user's skills counts too.
// The real path, its last folder that is there followed.
const real = (path: string): string => (existsSync(path) || dirname(path) === path ? whole(path) : join(real(dirname(path)), basename(path)));
const SKILL_MANIFEST = /\/\.claude\/skills\/[^/]+\/\.claude-plugin(?:\/|$)/;
function loosePlugin(env: NodeJS.ProcessEnv, keys: Keys): (path: string, tree: boolean) => boolean {
  const folder = HOSTS.claude.stateFolder(env), skillsFolder = join(folder, 'skills');
  const mods = identity([], [join(folder, 'dev-mods')], keys), skills = identity([], [skillsFolder], keys), itself = identity([skillsFolder], [], keys);
  // The folder of the skill a path stands in, the skills folder for itself; null where the path leads there by a link further down.
  const skillOf = (path: string): string | null => (itself.is(path) || itself.is(dirname(path)) ? path : dirname(path) === path ? null : skillOf(dirname(path)));
  return (path, tree) => {
    if (mods.is(path) || [resolve(path), real(path)].some((p) => SKILL_MANIFEST.test(diskFold(p)))) return true;
    if (!skills.is(path)) return false;
    const skill = skillOf(resolve(path)) ?? skillOf(real(path));
    if (skill === null || skill === resolve(path) || skill === real(path)) return tree;
    return identity([], [join(skill, '.claude-plugin')], keys).is(path) || existsSync(join(skill, '.claude-plugin'));
  };
}
// A host settings file of any project by its name, Claude Code's and OpenCode's alone, and the folders that hold them.
const named = (files: string[]) => new RegExp(`\\/(?:${files.join('|')})$`);
const CLAUDE_SETTINGS = named(HOSTS.claude.switches.project);
const OPENCODE_SETTINGS = named(HOSTS.opencode.switches.project);
const PROJECT = named(SWITCHES.flatMap((s) => s.project));
const PROJECT_FOLDERS = SWITCHES.flatMap((s) => s.folders);
const projectSettings = (path: string) => [resolve(path), whole(path)].some((p) => PROJECT.test(diskFold(p)));

// The variables that lead a host to its settings and plugins, the guard to the owner's config, or the cedarloom command to its plugin.
const VARIABLES = ['HOME', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'CEDARLOOM_STATE_DIR', 'CEDARLOOM_PLUGIN_DIR', ...SWITCHES.flatMap((s) => s.vars)].join('|');
// Those that start a host without its hooks, and those that load other code into each program it starts.
const BARE = SWITCHES.flatMap((s) => s.bare).join('|');
const LOADERS = 'LD_PRELOAD|LD_AUDIT|LD_LIBRARY_PATH';
// What a settings text turns off: no new one of these may come in.
const OFF = [/disable_?all_?hooks"?\s*[:=]\s*true/i, /"cedarloom@[^"]*"\s*:\s*false/, /\b(?:hooks|plugins)"?\s*[:=]\s*false/, /cedarloom@(?:(?!cedarloom@)[^[])*?enabled"?\s*[:=]\s*false/, new RegExp(`"(?:${VARIABLES}|${BARE}|${LOADERS})"\\s*:`)];
// What keeps the plugin on: none of these may go.
const ON = [/"cedarloom@[^"]*"\s*:(?!\s*false)/, /plugins\.["']?cedarloom@/, /cedarloom/i];
const unmarked = (text: string) => text.replace(/^\uFEFF/, '');
// The text without its comments, a JSON text with each escape read too, also behind a byte order mark: a comment switches nothing. TOML's
// strings of several lines stand first, as a comment may follow their end; one may end in two quotes of its own.
const canon = (text: string) => { const value = json(unmarked(text)); return value === undefined ? text.replace(/("{3}(?:\\[^]|(?!"{3})[^\\])*(?:"{3,5})?|'{3}(?:(?!'{3})[^])*(?:'{3,5})?|"(?:\\.|[^"\\\n])*"?|'[^'\n]*')|#[^\n]*/g, '$1') : JSON.stringify(value); };
const switchesOff = (was: string, is: string) => OFF.some((rule) => rule.test(is) && !rule.test(was));
function turnsOff(before: string, after: string): boolean {
  const [was, is] = [canon(before), canon(after)];
  return switchesOff(was, is) || ON.some((rule) => rule.test(was) && !rule.test(is))
    // A settings file that no longer parses switches nothing on.
    || (/cedarloom/i.test(was) && json(before) !== undefined && json(after) === undefined);
}
// The names OpenCode reads the settings file at path by, none for another host's: a link's own folder is the one a relative entry counts from.
const openCodeFiles = (path: string, env: NodeJS.ProcessEnv, keys: Keys) => [
  ...HOSTS.opencode.switches.settings(env).filter((file) => existsSync(file) && identity([file], [], keys).is(path)),
  ...[resolve(path), whole(path)].filter((p) => OPENCODE_SETTINGS.test(diskFold(p))),
];
// Whether folder holds OpenCode's build of the plugin or its source, whichever of the two this guard runs from.
const servesOpenCode = (folder: string) => ['mts', 'mjs'].some((ending) => existsSync(join(folder, HOSTS.opencode.hookFile.replace(/m[jt]s$/, ending))));
// turnsOff for the settings file at path. OpenCode's keeps the plugin on by its entries alone; another folder in the plugin's place counts as off.
function fileTurnsOff(path: string, before: string, after: string, env: NodeJS.ProcessEnv, keys: Keys): boolean {
  const files = openCodeFiles(path, env, keys);
  if (!files.length) return turnsOff(before, after);
  return switchesOff(canon(before), canon(after)) || files.some((file) => {
    const [was, is] = [before, after].map((text) => openCodePlugin(text, file, env, servesOpenCode)) as [OpenCodePlugin, OpenCodePlugin];
    if (is.enabled === false) return was.enabled !== false;
    return was.enabled === true && (is.enabled === undefined || (was.path !== undefined && is.path !== was.path));
  });
}
const read = (path: string) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };

// A file's text after the hunks of a patch's Update section, or null where one does not fit it as written. A hunk starts at @@, with a
// line to look for first, and stands at the first place after the last one that holds its lines (*** End of File: the last); one that
// only adds stands at the end.
function hunked(text: string, body: string[]): string | null {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const hunks: { seek: string; old: string[]; next: string[]; last: boolean }[] = [];
  for (const line of body) {
    if (line.startsWith('@@') || !hunks.length) hunks.push({ seek: line.startsWith('@@') ? line.slice(3) : '', old: [], next: [], last: false });
    const hunk = hunks.at(-1)!;
    if (line.startsWith('@@')) continue;
    if (line.startsWith('***')) { hunk.last ||= line.startsWith('*** End of File'); continue; }
    if (!/^[ +-]|^$/.test(line)) return null;
    if (!line.startsWith('+')) hunk.old.push(line.slice(1));
    if (!line.startsWith('-')) hunk.next.push(line.slice(1));
  }
  let at = 0;
  const find = (wanted: string[], start: number) => { for (let i = start; i + wanted.length <= lines.length; i++) if (wanted.every((line, k) => lines[i + k] === line)) return i; return -1; };
  for (const { seek, old, next, last } of hunks) {
    if (seek) {
      const found = find([seek], at);
      if (found < 0 || !old.length) return null;
      at = found + 1;
    }
    const place = old.length ? find(old, last ? Math.max(at, lines.length - old.length) : at) : lines.length;
    if (place < 0) return null;
    lines.splice(place, old.length, ...next);
    at = place + next.length;
  }
  return `${lines.join('\n')}\n`;
}
// The text of each file a patch touches after it, by its real path (whole), null where the guard cannot tell.
function patched(patch: string, at: (file: string) => string): Map<string, string | null> {
  const after = new Map<string, string | null>();
  const sections: { kind: string; file: string; to?: string; body: string[] }[] = [];
  for (const line of patch.split('\n')) {
    const { kind, file }: { kind?: string; file?: string } = patchFiles(line)[0] ?? {};
    // Behind a blank, the host may take a header for a line of the file, or the other way round.
    if (kind && file && !line.startsWith('***')) return new Map();
    if (kind === 'Move to' && file) { if (sections.length) sections.at(-1)!.to = at(file); } else if (kind && file) sections.push({ kind, file: at(file), body: [] });
    else sections.at(-1)?.body.push(line);
  }
  const text = (file: string) => { const known = after.get(file); return known === undefined ? read(file) : known; };
  for (const { kind, file, to, body } of sections) {
    const before = text(file);
    const next = kind === 'Delete File' ? '' : kind === 'Add File' ? body.filter((l) => l.startsWith('+')).map((l) => `${l.slice(1)}\n`).join('') : before === null ? null : hunked(before, body);
    after.set(file, to === undefined ? next : '');
    if (to !== undefined) after.set(to, next);
  }
  return after;
}
// A file tool's text of the file before and after its call, or null where the input does not show it.
type Edit = { old_string?: unknown; new_string?: unknown; replace_all?: unknown; oldString?: unknown; newString?: unknown; replaceAll?: unknown };
function change(input: Record<string, unknown>, path: string, cwd: string, env: NodeJS.ProcessEnv): [string, string] | null {
  const before = read(path);
  const patch = [input['patchText'], input['command']].find((p): p is string => typeof p === 'string');
  if (patch !== undefined) {
    const after = patched(patch, (file) => whole(toolPath(file, cwd, env))).get(whole(path)) ?? null;
    return after === null ? null : [before, after];
  }
  if (typeof input['content'] === 'string') return [before, input['content']];
  let after = before;
  for (const edit of (Array.isArray(input['edits']) ? input['edits'] : [input]) as Edit[]) {
    const old = edit.old_string ?? edit.oldString, next = edit.new_string ?? edit.newString;
    if (typeof old !== 'string' || typeof next !== 'string' || !after.includes(old)) return null;
    const all = edit.replace_all ?? edit.replaceAll;
    // Which of several places an edit takes is the host's to say.
    if (!all && old !== '' && after.split(old).length > 2) return null;
    after = all ? after.replaceAll(old, () => next) : after.replace(old, () => next);
  }
  return [before, after];
}

// The env block of a Claude Code settings text, also behind a byte order mark: as a reader that takes comments has it, and one that does not.
const envsOf = (text: string) => {
  const env = (value: unknown) => (value as { env?: Record<string, unknown> | null } | null | undefined)?.env;
  let strict: unknown;
  try { strict = JSON.parse(unmarked(text)); } catch { /* none */ }
  return [env(json(unmarked(text))), env(strict)];
};
const envBlock = (text: string) => envsOf(text).map((env) => JSON.stringify(env)).join('\n');
// Whether after sets a PATH there, for either reader, that before does not.
function setsPath(before: string, after: string): boolean {
  const was = envsOf(before);
  return envsOf(after).some((env, i) => env?.['PATH'] !== undefined && env['PATH'] !== was[i]?.['PATH']);
}

/** The rule of a file tool's call that writes the installed plugin or zsh's start file, or that turns the hooks or the plugin off or sets a
 * PATH in a host settings file; in a worker CedarLoom started (CEDARLOOM_WORKER), also of one that changes the env block of a Claude Code
 * settings file, which would reach its own hooks, or that makes or changes a plugin Claude Code loads without an install. tree: the call may move or remove a folder whole, so one above these counts too. Null for any other. */
export function switchedByFile(toolName: unknown, input: Record<string, unknown>, cwd: string, env: NodeJS.ProcessEnv, keys: Keys, tree = false): RuleId | null {
  const [user, plugin, zsh] = [settings(env, keys), installed(env, keys), startFile(env, keys)];
  // The user's Claude Code settings also before they are made: a custom config folder's path alone does not name them.
  const claudeUser = identity(HOSTS.claude.switches.settings(env), [], keys);
  const loose = env['CEDARLOOM_WORKER'] ? loosePlugin(env, keys) : () => false;
  const ruleOf = (path: string): RuleId | null => {
    if (loose(path, tree) && held('guard-switch')) return 'guard-switch';
    if ((plugin.is(path) || (tree && (plugin.holds(path) || user.holds(path)))) && held('guard-switch')) return 'guard-switch';
    if ((zsh.is(path) || (tree && zsh.holds(path))) && held('guard-shell')) return 'guard-shell';
    if (!user.is(path) && !claudeUser.is(path) && !projectSettings(path)) return null;
    const changed = change(input, path, cwd, env);
    if ((changed === null || fileTurnsOff(path, ...changed, env, keys)) && held('guard-switch')) return 'guard-switch';
    const claude = claudeUser.is(path) || [resolve(path), whole(path)].some((p) => CLAUDE_SETTINGS.test(diskFold(p)));
    if (!claude) return null;
    if (changed !== null && env['CEDARLOOM_WORKER'] && envBlock(changed[0]) !== envBlock(changed[1]) && held('guard-switch')) return 'guard-switch';
    return (changed === null || setsPath(...changed)) && held('guard-path') ? 'guard-path' : null;
  };
  return writeTargets(toolName, input).map((target) => ruleOf(toolPath(target, cwd, env))).find((rule) => rule !== null) ?? null;
}

const hostOf = (name: string): Agent | undefined => AGENTS.find((agent) => agent === name || HOSTS[agent].program === name || HOSTS[agent].switches.packages.includes(name));
// The host a package runner's word starts: a program or a package, whose version does not count.
const runBy = (word: string) => { const name = word.replace(/(?<=.)@[^/@]*$/, ''); return hostOf(diskFold(name)) ?? hostOf(program(name)); };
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
// The words after a program's subcommand name, which its options and their values alone may stand before; undefined for another one.
function after(args: string[], name: string): string[] | undefined {
  const at = args.indexOf(name);
  return at >= 0 && args.slice(0, at).every((w, i) => w.startsWith('-') || args[i - 1]?.startsWith('-')) ? args.slice(at + 1) : undefined;
}
// Copilot's settings that switch the plugin on, or set a variable of VARIABLES for its hooks. Copilot takes a key in snake_case too.
const COPILOT_KEY = new RegExp(`^(?:enabled_?plugins(?:$|\\..*cedarloom)|env(?:$|\\.(?:${VARIABLES}|${BARE}|${LOADERS})$))`, 'i');
// Whether a host's option or command runs it without its hooks, or without the settings that switch the plugin on.
const HOOKS_OFF = /\bfeatures\.(?:hooks|plugins)\s*=\s*false|\bplugins\..*cedarloom.*false/;
const HOST_OFF: Record<Agent, (args: string[], settingsText: (path: string) => string[]) => boolean> = {
  claude: (args, settingsText) => args.some((w) => w === '--bare' || w === '--safe-mode') || values(args, '--setting-sources').some((v) => !v.split(',').includes('user'))
    || values(args, '--settings').some((v) => { const texts = v.trim().startsWith('{') ? [v] : settingsText(v); return !texts.length || texts.some((text) => turnsOff('', text)); }),
  codex: (args) => {
    // codex features disable <feature>.
    const off = [...values(args, '--disable'), ...(after(after(args, 'features') ?? [], 'disable') ?? []).filter((_, i, words) => words[i - 1] !== '--enable')];
    return args.some((w) => w === '--ignore-user-config' || HOOKS_OFF.test(w)) || off.some((w) => w === 'hooks' || w === 'plugins');
  },
  antigravity: () => false,
  opencode: (args) => args.includes('--pure'),
  // copilot config [--rm] <key> [<value>]: a key alone is a read. Any word may be the key, as an option's value may stand before it.
  copilot: (args) => {
    if (args.some((w) => w === '--config-dir' || w.startsWith('--config-dir='))) return true;
    const at = args.indexOf('config'), rm = args.includes('--rm');
    const words = at < 0 ? [] : args.slice(at + 1).filter((w) => !w.startsWith('-'));
    return words.some((key, i) => fill(key) || ((rm || i + 1 < words.length) && (COPILOT_KEY.test(key) || (/^disable_?all_?hooks$/i.test(key) && !rm && !/^(?:off|false)$/i.test(words[i + 1] ?? '')))));
  },
};
// A variable of VARIABLES the command sets, or takes from the call's environment.
export const OTHER_CONFIG = new RegExp(`(?:^|[\\s;&|("'])(?:(?:${VARIABLES})\\+?=|(?:-u\\s*|--unset[= ]|unset\\s+)(?:${VARIABLES})\\b)`);

// A variable of BARE the command sets to a value, or one that changes how the Node.js or the shell that runs the hooks starts.
const STARTS_BARE = new RegExp(`(?:^|[\\s;&|("'])(?:${BARE}|NODE_OPTIONS|SHELLOPTS|BASH_ENV|ZDOTDIR|${LOADERS})\\+?=(?![\\s;&|)]|$)`);
// Whether a PATH the command sets may start another Node.js than the session's, which runs the hooks by its name.
const PATHS = /(?:^|[\s;&|("'])PATH=((?:\\?"[^"]*"|'[^']*'|\\.|[^\s;&|)"'\\])*)/g;
function otherNode(command: string, calls: string[][], start: string, env: NodeJS.ProcessEnv): boolean {
  // The quotes around a value inside a quoted text are escaped; any other backslash leaves a folder the guard cannot tell.
  const values = new Set([...command.matchAll(PATHS)].map(([, value = '']) => value.replace(/^\\"([^]*)\\"$/, '$1').replace(/\\ /g, ' ').replace(/["']/g, '')));
  if (!values.size) return false;
  const folders = commandFolders(calls, start, env), there = new Map<string, string | null>();
  const node = (folder: string) => {
    if (!there.has(folder)) there.set(folder, existsSync(join(folder, 'node')) ? whole(join(folder, 'node')) : null);
    return there.get(folder)!;
  };
  // The first node of a PATH, null where a folder before it is one the guard cannot tell; a relative folder counts from each the command leads to.
  const first = (path: string) => {
    for (const written of path.split(':')) {
      for (const folder of expand(written, env).split(':')) {
        if (/[$`\\]/.test(folder)) return null;
        const found = (isAbsolute(folder) ? [folder] : folders.map((f) => resolve(f, folder))).map(node).find((file) => file !== null);
        if (found) return found;
      }
    }
    return null;
  };
  const own = first(env['PATH'] ?? '');
  return [...values].some((value) => first(value) !== own);
}

// Whether a cd or an option leads to a folder the guard cannot tell.
const strays = (calls: string[][], folders: string[], env: NodeJS.ProcessEnv) => calls.some((call) => { const to = cdTarget(call, env); return to !== null && !folders.some((folder) => isFolder(from(folder, to))); });
// The texts of the settings file a host reads by path: a relative one in each folder the command's cd calls lead to that holds it, as
// calls repeats the calls per shell and does not tell which cd stands before the host. None where there is no such file, or the folder
// is one the guard cannot tell.
function startedWith(path: string, calls: string[][], command: string, start: string, env: NodeJS.ProcessEnv): string[] {
  const file = expand(path, env);
  if (isAbsolute(file)) return [read(file)].filter(Boolean);
  const folders = commandFolders(calls, start, env);
  const lost = lostFolder(command, env) || strays(calls, folders, env);
  return lost ? [] : folders.map((folder) => read(from(folder, file))).filter(Boolean);
}

// Whether the words after a host's program start its sign-in: one of its commands behind nothing but options and their values, where neither
// help nor its state is asked for. A later word the shell fills in may be the command's.
function signsIn(agent: Agent, args: string[]): boolean {
  if (args.some((w) => w === '--help' || w === '-h')) return false;
  const { args: own, also, state } = HOSTS[agent].signIn;
  const words = args.flatMap((word, i) => (word.startsWith('-') ? [] : [{ word, value: i > 0 && args[i - 1]!.startsWith('-') }]));
  const reads = ['help', ...(state ? state.args.slice(own.length) : [])];
  return [own, ...also].some((command) => command.length > 0 && words.some((_, at) => words.slice(0, at).every(({ value }) => value)
    && command.every((part, k) => { const word = words[at + k]?.word; return word === part || (k > 0 && word !== undefined && fill(word)); })
    && !words.slice(at + command.length).some(({ word }) => reads.includes(word))));
}

/** The rule of a shell command that starts a host's sign-in, that asks OpenCode's API for more than a harmless read, that runs a Copilot workflow, that turns the hooks or the plugin off, by a host's command or a write of its settings or of the installed plugin, or that changes zsh's start file; null for any other. written: the targets its redirects write. */
export function switchedByShell(command: string, calls: string[][], written: string[], cwd: string, env: NodeJS.ProcessEnv, keys: Keys): RuleId | null {
  const elsewhere = OTHER_CONFIG.test(command), bare = STARTS_BARE.test(command), start = resolve(home(env), expand(cwd, env));
  let other: boolean | undefined;
  for (const [name = '', ...rest] of calls) {
    let run = program(name), args = rest.map(shown);
    const at = RUNS.has(run) ? args.findIndex((w) => runBy(w) !== undefined) : -1;
    if (at >= 0) { run = runBy(args[at]!)!; args = args.slice(at + 1); }
    // gh copilot runs Copilot CLI with the words after it (gh copilot --help).
    const copilot = run === 'gh' ? after(args, 'copilot') : undefined;
    if (copilot) { run = 'copilot'; args = copilot; }
    const host = hostOf(run);
    if ((host || fill(name)) && pluginOff(args) && held('guard-switch')) return 'guard-switch';
    if (host && (elsewhere || bare || (other ??= otherNode(command, calls, start, env)) || HOST_OFF[host](args, (path) => startedWith(path, calls, command, start, env))) && held('guard-switch')) return 'guard-switch';
    if ((host ? signsIn(host, args) : fill(name) && AGENTS.some((agent) => signsIn(agent, args))) && held('agent-sign-in')) return 'agent-sign-in';
    if (host === 'opencode' && refusedApi(after(args, 'api')) && held('opencode-api')) return 'opencode-api';
    if (host === 'copilot' && after(args, 'workflow')?.includes('run') && held('copilot-workflow')) return 'copilot-workflow';
    // A watcher started with another config merges by that one.
    if (elsewhere && run === 'cedarloom' && ['start', 'poll'].includes(args[0] ?? '') && held('guard-switch')) return 'guard-switch';
  }
  const readFrom = (ones: string[][]) => readings(command, ones, written, start, env, () => [...above([...settingsFiles(env), ...lists(env), ...plugins(env), ...ownerFiles(env), ...ownerFolders(env), ...startFiles(env)]), ...PROJECT_FOLDERS]);
  const reads = readFrom(calls), loose = loosePlugin(env, keys);
  const [user, plugin, isLinked] = [settings(env, keys), installed(env, keys), linked(env, keys)];
  // A shell that keeps its folder stays out of the folders whose every file is guarded, where any later name is one of them. An option
  // that starts one command there leaves the shell where it is.
  if (keepsFolder(env)) {
    const owned = identity([], ownerFolders(env), keys);
    if (readFrom(calls.filter(([name]) => name !== IN_FOLDER)).some(({ folders }) => folders.some((folder) => folder !== start && (plugin.is(folder) || owned.is(folder)))) && held('guard-switch')) return 'guard-switch';
  }
  const changes = (some: typeof reads) => {
    const moved = some.flatMap(({ calls: ones, folders }) => ones.map((call) => places(call, folders, env)));
    return { gone: moved.flatMap((m) => m.gone), made: [...moved.flatMap((m) => m.made), ...some.flatMap(({ targets, folders }) => targets.flatMap((r) => folders.map((folder) => from(folder, expand(shown(r), env)))))] };
  };
  const { gone, made } = changes(reads);
  const off = [...gone, ...made].some((path) => plugin.is(path) || plugin.holds(path) || user.holds(path))
    // Behind a / the link is followed, into the checkout.
    || [...gone, ...made.filter((path) => !path.endsWith('/'))].some(isLinked)
    || made.some((path) => user.is(path) || projectSettings(path))
    // Also by the folder made for it, as a cd into one that is not there yet is not followed.
    || (!!env['CEDARLOOM_WORKER'] && (made.some((path) => loose(path, true)) || reads.some(({ calls: ones, folders }) => ones.some(([name = '', ...words]) => program(name) === 'mkdir' && words.some((w) => folders.some((folder) => loose(from(folder, expand(shown(w), env)), false)))))))
    || gone.some((path) => (user.is(path) || projectSettings(path)) && fileTurnsOff(path, read(path), '', env, keys));
  if (off && held('guard-switch')) return 'guard-switch';
  if (!held('guard-shell')) return null;
  const zsh = startFile(env, keys);
  if ([...gone, ...made].some((path) => zsh.is(path) || zsh.holds(path))) return 'guard-shell';
  // By its name alone where the shell fills in a folder before it, or where an option or a cd leads a relative path, read below $ here, to one the guard cannot tell.
  const astray = changes(reads.filter((read) => strays(read.calls, read.folders, env)).map((read) => ({ ...read, folders: ['/$'] })));
  return [...gone, ...made, ...astray.gone, ...astray.made].some((path) => /\/\.zshenv(?:\.zwc)?$/.test(diskFold(path)) && /[$`]|\/~/.test(path)) ? 'guard-shell' : null;
}
