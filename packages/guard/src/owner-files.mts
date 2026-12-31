// Whether a call writes a file only the owner writes (packages/shared/src/state.mts ownerFiles and ownerFolders). A path is compared by identity: the
// device and inode of each folder on its way that exists, with the names after it as the disk compares them (diskFold), so no link,
// spelling or .. hides the file. A shell command is also read as text, for a path inside a script or a word the guard does not split.
import { accessSync, constants, lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { ownerFiles, ownerFolders, stateFolder, userFolder } from '@cedarloom/shared/state';
import { diskFold } from '@cedarloom/shared/fold';
import { LOCK_FOLDER } from '@cedarloom/hosts/host';
import { HOSTS } from '@cedarloom/hosts/registry';
import { held, OVER, program, shown } from '@cedarloom/config/guard-names';
import { GIT_VALUES } from './commands.mts';
import { reads } from './reads.mts';
import { IN_FOLDER } from './unwrap.mts';

export const home = (env: NodeJS.ProcessEnv) => env['HOME'] || homedir();
// A word's ~, $NAME, ${NAME}, ${NAME:-other} and ${NAME:+other} as the shell fills them in from env; a name env does not hold stays as
// written, and an operator that takes a part off a value (${NAME%/}) leaves it whole here. Each level inside another reads its text
// again, so past 20 levels, which no command needs, the word is not read.
export const expand = (word: string, env: NodeJS.ProcessEnv, depth = 0): string => {
  if (depth > 20) throw OVER;
  const text = word.replace(/^~(?=\/|$)/, home(env));
  // No ${ closes behind the last }.
  const last = text.lastIndexOf('}');
  let out = '', at = 0;
  for (let dollar = text.indexOf('$'); dollar >= 0; dollar = text.indexOf('$', at)) {
    out += text.slice(at, dollar);
    const braced = text[dollar + 1] === '{';
    const start = dollar + (braced ? 2 : 1);
    const name = run(/\w+/y, text, start);
    let end = start + name.length, how = '', other = '';
    if (braced && name) {
      how = run(/:?[-+=]/y, text, end);
      const from = end + how.length;
      const close = last < from ? -1 : how ? closing(text, from, last) : text[end] === '}' || /[%#/^,:@]/.test(text[end]!) ? text.indexOf('}', end) : -1;
      other = how && text.slice(from, close);
      end = close + 1;
    }
    if (!name || !end) { out += '$'; at = dollar + 1; continue; }
    at = end;
    const value = name === 'HOME' ? home(env) : env[name];
    if (how.endsWith('+')) out += value ? expand(other, env, depth + 1) : '';
    else out += value || (how ? expand(other, env, depth + 1) : text.slice(dollar, end));
  }
  return out + text.slice(at);
};
// What a sticky pattern takes of text at from.
const run = (pattern: RegExp, text: string, from: number) => { pattern.lastIndex = from; return pattern.exec(text)?.[0] ?? ''; };
// The } that closes a ${NAME:-other} whose other starts at from: the first that closes no ${...} within it, else the last one of text.
function closing(text: string, from: number, last: number): number {
  for (let i = from; i <= last; i++) {
    if (text[i] === '}') return i;
    if (text[i] !== '$' || text[i + 1] !== '{') continue;
    let brace = i + 2;
    while (text[brace] !== '{' && text[brace] !== '}') brace++;
    if (text[brace] === '}') i = brace;
  }
  return last;
}
// A path from folder on, its .. left for the disk to resolve, which follows a link before it: so does realpathSync.native, while
// realpathSync takes a .. off the text first on some Node.js versions.
export const from = (folder: string, path: string) => (isAbsolute(path) ? path : `${folder}/${path}`);

// The links one path is followed through before it gives up (Linux's MAXSYMLINKS) and the longest path read: twice what a disk takes
// (Linux's PATH_MAX), for a folder and a name below it. A command that leads its cd calls to more folders or names more paths than
// this is refused, before its reading takes the hook's time.
const HOPS = 40;
const LONGEST = 2 * 4096;
const FOLDERS = 200;
const LOOKS = 50_000;

// A path as one key per folder on its way that exists, itself included: that folder's device and inode and the names after it. A link to
// what is not there yet adds the keys of the path it names. Each look at the disk and each path's keys are kept, for one tool call.
export type Keys = (path: string) => string[];
export function disk(): Keys {
  const looks = new Map<string, { id: string | null; to: string | null }>();
  const look = (path: string) => {
    let found = looks.get(path);
    if (!found) {
      if (looks.size >= LOOKS) throw new Error(`it names more than ${LOOKS} paths`);
      found = { id: null, to: null };
      try {
        const at = statSync(path, { bigint: true, throwIfNoEntry: false });
        if (at) found.id = `${at.dev}:${at.ino}`;
        else if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) found.to = readlinkSync(path);
      } catch { /* not there, as below a file */ }
      looks.set(path, found);
    }
    return found;
  };
  const walk = (path: string, rest = '', hops = 0): string[] => {
    const out: string[] = [];
    for (let at = path; ; at = dirname(at)) {
      const { id, to } = look(at);
      // Above a .. the disk goes on from the folder it leads to, and nowhere from one that is not there.
      if (basename(at) === '..') {
        if (id === null) return out;
        at = realpathSync.native(at);
      }
      if (id !== null) out.push(id + rest);
      else if (to !== null && hops < HOPS) out.push(...walk(from(dirname(at), to), rest, hops + 1));
      if (dirname(at) === at) return out;
      if (basename(at) !== '.') rest = `/${diskFold(basename(at))}${rest}`;
    }
  };
  const kept = new Map<string, string[]>();
  return (path) => {
    let keys = kept.get(path);
    if (!keys) kept.set(path, keys = [...new Set([path, resolve(path)])].filter((p) => p.length <= LONGEST).flatMap((p) => walk(p)));
    return keys;
  };
}
// Two tests of a path against files and folders: is, whether it is one of the files or in one of the folders, and holds, whether it is a
// folder above one.
export function identity(files: string[], folders: string[], keys: Keys): { is: (path: string) => boolean; holds: (path: string) => boolean } {
  // By the path it is known by and, where a folder of that is a link, by the real one.
  const known = (paths: string[]) => new Set(paths.flatMap((path) => [path, whole(path)]).flatMap(keys));
  const file = known(files), folder = [...known(folders)], all = [...file, ...folder];
  return {
    is: (path) => keys(path).some((key) => file.has(key) || folder.some((f) => key === f || key.startsWith(`${f}/`))),
    holds: (path) => keys(path).some((key) => all.some((k) => k.startsWith(`${key}/`))),
  };
}

// A separator as the shell reads it: repeated slashes and `./` segments name the same path.
const S = '\\/+(?:\\.\\/+)*';
// Matched against the command as the disk folds it.
const CONFIG_NAME = new RegExp(`(?:\\.config|xdg_config_home)\\}?${S}cedarloom${S}cedarloom\\.json`, 'i');
// The hooks' compiled code, which the guard runs from.
const COMPILED_NAMES = [
  new RegExp(`(?:\\.local${S}state|xdg_state_home(?::?-[^}]*)?)\\}?["']?${S}cedarloom${S}compile-cache(?![\\w.-])`, 'i'),
  new RegExp(`cedarloom_state_dir(?::?-[^}]*)?\\}?["']?${S}compile-cache(?![\\w.-])`, 'i'),
];
const XDG_NAMES = [
  CONFIG_NAME,
  new RegExp(`(?:\\.config|xdg_config_home)\\}?${S}cedarloom${S}rules(?![\\w.-])`, 'i'),
  ...COMPILED_NAMES,
  new RegExp(`(?:\\.config|xdg_config_home)\\}?${S}cedarloom${S}(?:flows|scorers)(?![\\w.-])`, 'i'),
  new RegExp(`(?:\\.local${S}state|xdg_state_home(?::?-[^}]*)?)\\}?["']?${S}cedarloom${S}watcher${S}(?:overrides|caps|unsandboxed|host|retries|watch-removed)\\.json`, 'i'),
  new RegExp(`(?:\\.local${S}state|xdg_state_home(?::?-[^}]*)?)\\}?["']?${S}cedarloom${S}extensions(?![\\w.-])`, 'i'),
  new RegExp(`cedarloom_state_dir(?::?-[^}]*)?\\}?["']?${S}watcher${S}(?:overrides|caps|unsandboxed|host|retries|watch-removed)\\.json`, 'i'),
  new RegExp(`cedarloom_state_dir(?::?-[^}]*)?\\}?["']?${S}extensions(?![\\w.-])`, 'i'),
];
// The lock of an administrator (docs/plugins/guard.md): its files, by name, so that a folder cedarloom elsewhere is none, and each host's locked settings.
const LOCK = {
  files: [...['guard.json', 'guard.sh', 'node'].map((name) => join(LOCK_FOLDER, name)), ...Object.values(HOSTS).flatMap(({ lock }) => lock?.file(process.platform) ?? [])],
  folders: [join(LOCK_FOLDER, 'plugin')],
};
// The owner's files and folders with their names in a command's text: all of them, and those the guard itself runs by, its settings in the user config,
// its compiled code and its lock.
type Owned = { files: string[]; folders: string[]; names: RegExp[] };
const all = (env: NodeJS.ProcessEnv): Owned => ({ files: [...ownerFiles(env), ...LOCK.files], folders: [...ownerFolders(env), ...LOCK.folders], names: XDG_NAMES });
const guards = (env: NodeJS.ProcessEnv): Owned => ({ files: [join(userFolder(env), 'cedarloom.json'), ...LOCK.files], folders: [join(stateFolder(env), 'compile-cache'), ...LOCK.folders], names: [CONFIG_NAME, ...COMPILED_NAMES] });
// The rule of a write that touches one of the owner's files, with the path that does (touched): guard-files where it may be one the guard runs by, else the others'.
function ruleOf(env: NodeJS.ProcessEnv, touched: (owned: Owned) => string | undefined): { rule: 'guard-files' | 'owner-files'; path: string } | null {
  const path = touched(all(env));
  if (path === undefined) return null;
  const guard = held('guard-files') ? touched(guards(env)) : undefined;
  return guard !== undefined ? { rule: 'guard-files', path: guard } : held('owner-files') ? { rule: 'owner-files', path } : null;
}
const below = (path: string, folder: string) => { const rel = relative(folder, path); return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : null; };
// The real path of a file, a link resolved too, else of its folder; and the path a link names, as a command would spell it.
export const whole = (path: string) => { try { return realpathSync.native(path); } catch { try { return resolve(realpathSync.native(dirname(path)), basename(path)); } catch { return path; } } };
const target = (path: string) => { try { return resolve(dirname(path), readlinkSync(path)); } catch { return null; } };
// The owner's file a command's text names, if any: the absolute path and the real one (a linked user config), the path below the home
// folder (which ~/, $HOME/ and a cd to the home folder share), the path below the config or state home as the XDG variables or their
// defaults reach it, the path from the session's folder, or the path below the home folder split at any folder (cd to the first part,
// then the rest). rules is a common word, so where each path is a word names reads (literal), the split at that folder counts only
// where the first part does not go on into another folder.
function spells(text: string, calls: string[][], at: string, env: NodeJS.ProcessEnv, { files, folders, names: spelled }: Owned): string | undefined {
  const seen = diskFold(text);
  const literal = LITERAL.test(seen) && calls.every((call) => reads(call) || program(call[0] ?? '') === 'cp');
  const goesOn = (first: string) => seen.split(first).slice(1).every((after) => /^\/\w/.test(after));
  return spelled.flatMap((name) => name.exec(seen)?.[0] ?? [])[0] ?? [...files, ...folders].find((file) => {
    const rel = below(file, home(env));
    const names = [file, whole(file), target(file), rel, below(file, at)].map((name) => (name === null ? null : diskFold(name)));
    const parts = rel === null ? [] : diskFold(rel).split('/');
    const loose = literal && file === join(userFolder(env), 'rules');
    return names.some((name) => name !== null && seen.includes(name)) || parts.slice(1).some((_, i) => seen.includes(parts.slice(0, i + 1).join('/')) && seen.includes(parts.slice(i + 1).join('/')) && !(loose && goesOn(parts.slice(0, i + 1).join('/'))));
  });
}
// A command's text without anything the shell fills in, matches or pipes on, and without a ..: its paths are its words.
const LITERAL = /^(?!.*\.\.)[\w\s.,/~"'&;<>@-]*$/s;
// What may stand attached after the letters of a short option or of several in one word (-ofile, -uofile); no name holds more than 255.
export const attached = (word: string) => Array.from(/^-(\w{1,255})./.exec(word)?.[1] ?? '', (_, i) => word.slice(i + 2)).filter(Boolean);
// The rule of a shell command that names an owner's file and the path it names, or null: run inside an owner's folder, where any relative name is one of its files, in its text
// (spells), or by a word of its calls or a redirect's target, whole, after its = or after a short option's letters, from the session's
// folder or one the command's cd calls lead to; or moves, removes or replaces an owner's file or a folder above one (places).
export const namesOwnerFile = (text: string, calls: string[][], redirects: string[], cwd: string, env: NodeJS.ProcessEnv, keys: Keys) =>
  ruleOf(env, (owned) => names(text, calls, redirects, cwd, env, keys, owned));
function names(text: string, calls: string[][], redirects: string[], cwd: string, env: NodeJS.ProcessEnv, keys: Keys, owned: Owned): string | undefined {
  const { files, folders } = owned;
  const owner = identity(files, folders, keys);
  const touches = (path: string) => owner.is(path) || owner.holds(path);
  const start = resolve(home(env), expand(cwd, env));
  if (owner.is(start)) return start;
  const spelled = spells(text, calls, start, env, owned);
  if (spelled !== undefined) return spelled;
  for (const reading of readings(text, calls, redirects, start, env, () => above([...files, ...folders]))) {
    // In a folder the guard cannot tell, a bare word such as flows names no file by itself, but as an operand of a program that changes it.
    const named = (word: string, call: string[]) => !reading.lost || /[./]/.test(word) || CHANGES.has(program(call[0] ?? '')) || (program(call[0] ?? '') === 'find' && call.some((w) => /^-(?:delete|exec|ok)/.test(w)));
    const words = new Set([...reading.calls, reading.targets].flatMap((call) => call.flatMap((w) => { const word = shown(w); return [word, word.slice(word.indexOf('=') + 1), ...attached(word)].filter((one) => named(one, call)); })));
    for (const word of words) {
      const path = expand(word, env), folder = path === '' ? undefined : reading.folders.find((one) => owner.is(from(one, path)));
      if (folder !== undefined) return from(folder, path);
    }
    for (const call of reading.calls) {
      const { gone, made } = places(call, reading.folders, env), path = [...gone, ...made].find(touches);
      if (path !== undefined) return path;
    }
    const path = swept(text, reading, env, [...files, ...folders]).find(touches);
    if (path !== undefined) return path;
  }
  return undefined;
}
const CHANGES = new Set(['chmod', 'chown', 'chgrp']);
// The folders a cd to a path leads to from each of at.
const led = (to: string | null, at: string[]) => (to === null ? [] : [...new Set(at.flatMap((folder) => [resolve(folder, to), from(folder, to)]).filter(isFolder).map(whole))]);
// Where each call of a reading stands: in the folder the last cd before it leads to, or in any of the reading's folders where the text holds
// more than plain commands or a cd that may not run (a || cd b, a && cd b; c). calls holds the commands once for each shell they are read as.
export function standing(text: string, { calls, folders, starts }: Reading, env: NodeJS.ProcessEnv): string[][] {
  const rest = text.replace(/\\.|'[^']*'|"[^"$`]*"|\{\}|\|\|\s*(?:exit|return)\b/gs, ' ');
  const moves = calls.filter((call) => cdTarget(call, env) !== null).length, seen = rest.match(/(?:^|[;\n]|&&)\s*cd(?=\s)/g)?.length ?? 0;
  const size = calls.length * seen / moves;
  if (!size || !Number.isInteger(size) || BACK.test(rest) || /[()`{}]|<<|(?<![&>])&(?![&>])|\b(?:then|else|do|case)\b|\bcd\b[^;\n&]*\||\|\s*\n\s*cd\b|&&\s*cd\b[^;\n]*[;\n]/.test(rest)
    || calls.some((call, i) => call.join('\n') !== calls[i % size]!.join('\n'))) return calls.map(() => folders);
  let at = starts;
  const stands = calls.slice(0, size).map((call) => {
    const to = led(cdTarget(call, env), at);
    return to.length ? at = to : at;
  });
  return calls.map((_, i) => stands[i % size]!);
}
// The folders the find calls of a reading remove files below, by -delete or an -exec of a program that does more than read, whatever else
// they ask of a file. One is left out where each path of owned below it fits a `! -path '...*'` of a -delete without -o or brackets; an
// -exec may remove a folder whole, and -prune has no effect on -delete. Where the guard cannot tell the folder, a . counts only after a cd.
// SWEEPS: the most folders the finds of a command may start in, each counted once for each shell the command is read as.
const SWEEPS = 1000;
function swept(text: string, reading: Reading, env: NodeJS.ProcessEnv, owned: string[]): string[] {
  const finds = reading.calls.flatMap(([name = '', ...args], call) => {
    if (program(name) !== 'find') return [];
    const words = args.map((w) => expand(shown(w), env));
    const runs = words.some((w, i) => /^-(?:exec|ok)(?:dir)?$/.test(w) && !reads(words.slice(i + 1))), acts = words.indexOf('-delete');
    if (!runs && acts < 0) return [];
    if (words.includes('-files0-from')) throw new Error('its find reads the folders it removes files below from a file');
    // Its options stand before the folders, on macOS a folder also as the value of -f.
    const test = words.findIndex((w) => /^(?:-(?!-$|[EHLPXdsx]*f(?:$|[./])|[EHLPXdsx]+$|D$|O\d?$)|[(!])/.test(w));
    const before = words.slice(0, test < 0 ? undefined : test), joined = words.some((w) => /^(?:-o|-or|,|[()])$/.test(w)), not = (w = '') => /^(?:!|-not)$/.test(w);
    // With -L, -type l finds only links that lead nowhere.
    if ((words.includes('-follow') || before.some((w) => /^-[EHPXdsx]*L/.test(w))) && (joined || words.some((w) => not(w)) || !words.some((w, i) => w === '-type' && words[i + 1] === 'l'))) throw new Error('its find follows links to the files it removes');
    const starts = before.flatMap((w) => (w.startsWith('-') ? /^-[EHLPXdsx]*f([./].*)$/.exec(w)?.[1] ?? [] : w));
    // The pattern as written: a ~ or $NAME still in it was quoted, and find reads it as those characters.
    const left = runs || joined ? [] : words.slice(0, acts).flatMap((w, i) => (w === '-path' && not(words[i - 1]) && !not(words[i - 2]) && /^[^[\\?$`~]*\*$/.test(shown(args[i + 1] ?? '')) ? [shown(args[i + 1]!).split(/\*+/)] : []));
    return (starts.length ? starts : ['.']).map((start) => ({ call, start, left }));
  });
  if (!finds.length) return [];
  if (finds.length > SWEEPS) throw new Error('its find calls remove files below too many folders');
  const moved = reading.lost ? new Set([...new Set(reading.calls.map((call) => cdTarget(call, env)))].flatMap((to) => led(to, reading.folders))) : null;
  const stands = standing(text, reading, env), paths = [...new Set(owned.flatMap((path) => [path, whole(path)]))];
  return finds.flatMap(({ call, start, left }) => stands[call]!.filter((folder) => !moved || moved.has(folder) || !/^(?:\.\/*)+$/.test(start)).map((folder) => from(folder, start)).filter((path) => {
    const real = left.length ? whole(path) : '', inside = real && paths.flatMap((one) => below(one, real) ?? []);
    return !inside || !inside.length ||!inside.every((rel) => left.some((parts) => fits(`${start.replace(/\/+$/, '')}/${rel}`, parts)));
  }));
}
// Whether a path fits a pattern that ends in *, given as the parts between its *, each of which stands for any characters, a / too.
function fits(path: string, [first = '', ...parts]: string[]): boolean {
  let at = path.startsWith(first) ? first.length : -1;
  for (const part of parts) if (at >= 0) at = path.indexOf(part, at) < 0 ? -1 : path.indexOf(part, at) + part.length;
  return at >= 0;
}

// The folder a cd or pushd call or an option names, or null for another program's call.
export const cdTarget = ([name = '', ...args]: string[], env: NodeJS.ProcessEnv): string | null => {
  if (name === IN_FOLDER) return expand(shown(args[0] ?? ''), env);
  if (!['cd', 'pushd'].includes(program(name))) return null;
  const dashes = args.indexOf('--');
  return expand(shown((dashes < 0 ? args.find((a) => !a.startsWith('-')) : args[dashes + 1]) ?? '~'), env);
};
export const isFolder = (path: string) => { try { return statSync(path).isDirectory(); } catch { return false; } };
// Whether a call's shell may start in another folder than the session's, the only one its hook input names: Copilot's adapter
// (plugins/cedarloom/hooks/copilot.mts) sets the variable.
export const keepsFolder = (env: NodeJS.ProcessEnv) => env['CEDARLOOM_SHELL_FOLDER'] === 'kept';
// A cd that starts a command, its folder as written, and the words that lead back to a folder of an earlier call.
const PLACED = /^\s*cd[ \t]+(?:--[ \t]+)?(?:"([^"$`\\]*)"|'([^']*)'|([^\s;&|()<>$`'"\\*?[{]+))[ \t]*(?:&&|;|\n)/;
const BACK = /\b(?:popd|OLDPWD|DIRSTACK)\b|(?<![^\s=:;&|(])~[-+\d]|\b(?:cd|pushd)\s+(?:-[-\w]+\s+)*[-+]\d*(?=[\s;&|)<>]|$)|\bpushd[ \t]*(?:$|[;&|)<>\n])/;
const enters = (path: string) => { try { accessSync(path, constants.X_OK); return isFolder(path); } catch { return false; } };
/** Whether the guard cannot tell the folder a command starts in: its shell may start elsewhere (keepsFolder), and the command does not start with a cd to an absolute one. */
export function lostFolder(command: string, env: NodeJS.ProcessEnv): boolean {
  if (!keepsFolder(env)) return false;
  const [, double, single, bare = ''] = PLACED.exec(command) ?? [];
  const to = double ?? single ?? bare.replace(/^~(?=\/|$)/, home(env));
  return !isAbsolute(to) || !enters(to) || BACK.test(command.replace(/["'\\]/g, ''));
}
// The real path of each folder above one of paths, as written and as the disk resolves it: where a relative path may name one of them.
export const above = (paths: string[]) => [...new Set(paths.flatMap((path) => [path, whole(path)]).flatMap((path) => {
  const folders: string[] = [];
  for (let at = dirname(path); at !== folders.at(-1); at = dirname(at)) folders.push(at);
  return folders.filter(isFolder).map(whole);
}))];
// A word whose path starts at the shell's folder or the one before it, or leads up first, without that start.
const down = (word: string) => word.replace(/^((?:-{0,2}[\w-]+=)?)(?:~[-+]\d*|~\d+|\$(?:OLD)?PWD|\$\{(?:OLD)?PWD[^}]*\}|\$\(\s*pwd\b[^()]*\)|`\s*pwd\b[^`]*`)(?=\/|$)/, '$1.').replace(/^((?:-{0,2}[\w-]+=)?|-\w{1,16})((?:[^=]*\/)?\.\.(?:\/[^]*)?)$/, (all, head: string, path: string) => (/^[/~$]/.test(path) ? all : head + (normalize(path).replace(/^(?:\.\.(?:\/|$))+/, '') || '.')));
/** How to read a command's relative words: from the session's folder and, where the guard cannot tell the folder the command starts in
 * (lost), from each of others, the folders above what it guards. As it may start beside or below one of them too, a word counts there
 * without the ../ it starts with. starts: the folders the command may start in. */
type Reading = { calls: string[][]; targets: string[]; folders: string[]; starts: string[]; lost: boolean };
export function readings(command: string, calls: string[][], targets: string[], start: string, env: NodeJS.ProcessEnv, others: () => string[]): Reading[] {
  const near = { calls, targets, folders: commandFolders(calls, start, env), starts: [start], lost: false };
  if (!lostFolder(command, env)) return [near];
  const lower = calls.map((call) => call.map((word) => down(shown(word)))), starts = others();
  return [near, { calls: lower, targets: targets.map((word) => down(shown(word))), folders: commandFolders(lower, start, env, starts), starts, lost: true }];
}
// The folder a command starts in, or the others it may start in, and each folder its cd calls and options lead to from there.
export function commandFolders(calls: string[][], start: string, env: NodeJS.ProcessEnv, others?: string[]): string[] {
  // followed: how many folders there were when a path was last followed from each; from no more than those it leads nowhere new.
  const folders = new Set(others ?? [start]), followed = new Map<string, number>();
  for (const call of calls) {
    const to = cdTarget(call, env);
    if (to === null || followed.get(to) === folders.size) continue;
    followed.set(to, folders.size);
    // cd takes a .. after a link off the path as written, cd -P after following the link: each folder is kept both ways.
    // From others, and with a .. left in it, by the real path alone, as they are many.
    for (const folder of [...folders].flatMap((f) => [resolve(f, to), from(f, to)])) try { if (statSync(folder).isDirectory()) folders.add(realpathSync.native(folder)).add(others || folder !== resolve(folder) ? whole(folder) : folder); } catch { /* cd fails there */ }
    if (folders.size > FOLDERS) throw new Error(`its cd calls lead to more than ${FOLDERS} folders`);
  }
  return [...folders];
}

// The paths a call moves away or removes (gone), and those it puts or writes something at (made), from each of folders. A move, copy or
// link puts its source's name in the folder its last operand or -t names, or the source in that path's place: where no folder is there,
// where it takes the source's contents (src/., ditto, and src/ for rsync and macOS' cp), and with -T or, over a link, ln -n.
const REMOVES = new Set(['mv', 'rm', 'rmdir', 'unlink', 'trash']);
const PUTS = new Set(['mv', 'cp', 'ln', 'install', 'rsync', 'ditto']);
const EDITS = new Set(['tee', 'touch', 'truncate', 'dd', 'sponge', 'patch', 'shred']);
const IN_PLACE = new Set(['sed', 'perl', 'ruby']);
export function places([name = '', ...args]: string[], folders: string[], env: NodeJS.ProcessEnv): { gone: string[]; made: string[] } {
  const run = program(name);
  if (run === 'git') {
    // git rm and git mv change the files too, but for rm --cached, which a --no-cached takes back.
    const sub = args.findIndex((w, k) => !w.startsWith('-') && !GIT_VALUES.has(args[k - 1] ?? ''));
    const cached = args.indexOf('--cached'), names = args.indexOf('--');
    return ['rm', 'mv'].includes(args[sub] ?? '') && (cached < 0 || args.some((w) => w.startsWith('--no-c')) || (names >= 0 && names < cached)) ? places(args.slice(sub), folders, env) : { gone: [], made: [] };
  }
  const words = args.map((w) => expand(run === 'dd' ? shown(w).replace(/^of=/, '') : shown(w), env));
  const operands = words.filter((w) => w !== '' && !w.startsWith('-'));
  const paths = (list: string[]) => folders.flatMap((folder) => list.map((path) => from(folder, path)));
  if (EDITS.has(run) || (IN_PLACE.has(run) && words.some((w) => /^(?:-\w*i|--in-place)/.test(w)))) return { gone: [], made: paths(operands) };
  // It writes its first operand's compiled form, and with a -t before that only lists it.
  if (run === 'zcompile') return { gone: [], made: words.slice(0, words.findIndex((w) => !w.startsWith('-'))).includes('-t') ? [] : paths(operands.slice(0, 1).map((w) => (w.endsWith('.zwc') ? w : `${w}.zwc`))) };
  if (!PUTS.has(run)) return { gone: REMOVES.has(run) ? paths(operands) : [], made: [] };
  const into = words.flatMap((w, i) => (/^(?:-t|--target-directory)$/.test(w) ? [words[i + 1] ?? ''] : /^(?:-t|--target-directory=)(.+)$/.exec(w)?.slice(1) ?? [])).at(-1);
  const sources = into === undefined ? operands.slice(0, Math.max(1, operands.length - 1)) : operands.filter((w) => w !== into);
  // ln with one operand links it in the folder it runs in.
  const to = into ?? (operands.length > 1 ? operands.at(-1) : run === 'ln' ? '.' : undefined);
  const letter = (letters: RegExp) => words.some((w) => letters.test(w));
  const instead = run === 'ditto' || (run !== 'rsync' && letter(/^(?:-\w*T|--no-target-directory$)/));
  const slash = run === 'rsync' || (run === 'cp' && process.platform !== 'linux');
  const overLink = run === 'ln' && letter(/^(?:-\w*[nh]|--no-dereference$)/);
  const made = to === undefined ? [] : paths([to]).flatMap((target) => {
    let folder = false;
    try { folder = !instead && statSync(target).isDirectory() && !(overLink && lstatSync(target).isSymbolicLink()); } catch { /* not there */ }
    return sources.flatMap((source) => {
      const contents = /(?:^|\/)\.{1,2}$/.test(source) || (slash && source.endsWith('/'));
      return [...(folder && !contents ? [] : [target]), ...(contents ? [] : [`${target}/${basename(source)}`])];
    });
  });
  return { gone: run === 'mv' ? paths(sources) : [], made };
}

// The files a file-write tool names: Claude Code's file_path or notebook_path (Antigravity's Path, which its adapter maps to file_path),
// OpenCode's path, and each file of a patch: Codex's apply_patch command or OpenCode's patchText. A patch names a file on an Add, Delete
// or Update header and a rename's target on Move to. The hosts trim the line and the path, Codex by Rust's whitespace, which holds
// U+0085, so the guard trims both as widely; between the colon and the path no line break, so an empty header takes no next line; one
// with blanks alone names the last of them.
const PATCH_SPACE = /[\s\u0085]/;
export const patchFiles = (patch: string): { kind: string; file: string }[] => patch.split(/[\r\n\u2028\u2029]/).flatMap((line) => {
  const header = /^[\s\u0085]*\*\*\* (Add File|Delete File|Update File|Move to):/.exec(line);
  if (!header) return [];
  let from = header[0].length, to = line.length;
  while (from < to - 1 && PATCH_SPACE.test(line[from]!)) from++;
  while (to > from + 1 && PATCH_SPACE.test(line[to - 1]!)) to--;
  return from < to ? [{ kind: header[1]!, file: line.slice(from, to) }] : [];
});
export function writeTargets(toolName: unknown, input: Record<string, unknown>): string[] {
  const patch = toolName === 'apply_patch' ? input['command'] : input['patchText'];
  const paths = [input['file_path'], input['notebook_path'], input['path']].filter((p): p is string => typeof p === 'string');
  return typeof patch === 'string' ? [...paths, ...patchFiles(patch).map((p) => p.file)] : paths;
}
// The rule of a file-write tool's target that is an owner's file, or null, by its path from the session's folder. OpenCode names this machine's files
// also as local:/path and local:~/path (its machines flag); a path in another environment is a name in the session's folder here. tree: the tool may
// move or remove a folder whole, so one above an owner's file counts too.
export const writesOwnerFile = (targets: string[], cwd: string, env: NodeJS.ProcessEnv, keys: Keys, tree = false) => ruleOf(env, ({ files, folders }) => {
  const owner = identity(files, folders, keys);
  return targets.map((t) => toolPath(t, cwd, env)).find((path) => owner.is(path) || (tree && owner.holds(path)));
})?.rule ?? null;
export const toolPath = (target: string, cwd: string, env: NodeJS.ProcessEnv) => from(resolve(cwd), target.replace(/^local:(?=[/~])/, '').replace(/^~(?=\/|$)/, home(env)));
