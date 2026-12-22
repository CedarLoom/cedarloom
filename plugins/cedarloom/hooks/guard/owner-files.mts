// Whether a call writes a file only the owner writes (core/state.mts ownerFiles and ownerFolders). A path is compared by identity: the
// device and inode of each folder on its way that exists, with the names after it as the disk compares them (diskFold), so no link,
// spelling or .. hides the file. A shell command is also read as text, for a path inside a script or a word the guard does not split.
import { readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { ownerFiles, ownerFolders } from '../../core/state.mts';
import { diskFold } from '../../shared/fold.mts';
import { program, shown } from './categories.mts';

const home = (env: NodeJS.ProcessEnv) => env['HOME'] || homedir();
// A word's ~, $NAME, ${NAME}, ${NAME:-other} and ${NAME:+other} as the shell fills them in from env; a name env does not hold stays as
// written, and an operator that takes a part off a value (${NAME%/}) leaves it whole here.
const expand = (word: string, env: NodeJS.ProcessEnv): string => word.replace(/^~(?=\/|$)/, home(env)).replace(/\$(?:\{(\w+)(?:(:?[-+=])((?:\$\{[^{}]*\}|[^}])*)|[%#/^,:@][^}]*)?\}|(\w+))/g, (text, braced?: string, how?: string, other = '', plain?: string) => {
  const name = braced ?? plain ?? '';
  const value = name === 'HOME' ? home(env) : env[name];
  if (how?.endsWith('+')) return value ? expand(other, env) : '';
  return value || (how === undefined ? text : expand(other, env));
});
// A path from folder on, its .. left for the disk to resolve, which follows a link before it: so does realpathSync.native, while
// realpathSync takes a .. off the text first on some Node.js versions.
const from = (folder: string, path: string) => (isAbsolute(path) ? path : `${folder}/${path}`);

// The links one path is followed through before it gives up (Linux's MAXSYMLINKS) and the longest path read: twice what a disk takes
// (Linux's PATH_MAX), for a folder and a name below it. A command that leads its cd calls to more folders or names more paths than
// this is refused, before its reading takes the hook's time.
const HOPS = 40;
const LONGEST = 2 * 4096;
const FOLDERS = 200;
const LOOKS = 50_000;

// The test of whether a path is an owner's file or in an owner's folder, with each look at the disk kept for the call.
function ownership(env: NodeJS.ProcessEnv): (path: string) => boolean {
  const ids = new Map<string, string | null>();
  const id = (path: string) => {
    let found = ids.get(path);
    if (found === undefined) {
      if (ids.size >= LOOKS) throw new Error(`it names more than ${LOOKS} paths`);
      try { const s = statSync(path, { bigint: true }); found = `${s.dev}:${s.ino}`; } catch { found = null; }
      ids.set(path, found);
    }
    return found;
  };
  // The path as one key per folder on its way that exists, itself included: that folder's identity and the names after it. A link to
  // what is not there yet adds the keys of the path it names.
  const keys = (path: string, rest = '', hops = 0): string[] => {
    const out: string[] = [];
    for (let at = path; ; at = dirname(at)) {
      const found = id(at);
      // Above a .. the disk goes on from the folder it leads to, and nowhere from one that is not there.
      if (basename(at) === '..') {
        if (found === null) return out;
        at = realpathSync.native(at);
      }
      if (found !== null) out.push(found + rest);
      else if (hops < HOPS) try { out.push(...keys(from(dirname(at), readlinkSync(at)), rest, hops + 1)); } catch { /* no link */ }
      if (dirname(at) === at) return out;
      if (basename(at) !== '.') rest = `/${diskFold(basename(at))}${rest}`;
    }
  };
  const files = new Set(ownerFiles(env).flatMap((file) => keys(file)));
  const folders = ownerFolders(env).flatMap((folder) => keys(folder));
  return (path) => [...new Set([path, resolve(path)])].filter((p) => p.length <= LONGEST).flatMap((p) => keys(p)).some((key) => files.has(key) || folders.some((folder) => key === folder || key.startsWith(`${folder}/`)));
}

// Matched against the command as the disk folds it.
const XDG_NAMES = [/(?:\.config|xdg_config_home)\}?\/cedarloom\/cedarloom\.json/i, /(?:\.config|xdg_config_home)\}?\/cedarloom\/flows(?![\w.-])/i, /(?:\.local\/state|xdg_state_home)\}?\/cedarloom\/watcher\/overrides\.json/i, /(?:\.local\/state|xdg_state_home)\}?\/cedarloom\/extensions(?![\w.-])/i];
const below = (path: string, folder: string) => { const rel = relative(folder, path); return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : null; };
// The real path of a file, a link resolved too, else of its folder; and the path a link names, as a command would spell it.
const whole = (path: string) => { try { return realpathSync.native(path); } catch { try { return resolve(realpathSync.native(dirname(path)), basename(path)); } catch { return path; } } };
const target = (path: string) => { try { return resolve(dirname(path), readlinkSync(path)); } catch { return null; } };
// Whether a command's text names an owner's file: the absolute path and the real one (a linked user config), the path below the home
// folder (which ~/, $HOME/ and a cd to the home folder share), the path below the config or state home as the XDG variables or their
// defaults reach it, the path from the session's folder, or the path below the home folder split at any folder (cd to the first part,
// then the rest).
function spells(text: string, at: string, env: NodeJS.ProcessEnv) {
  const seen = diskFold(text);
  return XDG_NAMES.some((name) => name.test(seen)) || [...ownerFiles(env), ...ownerFolders(env)].some((file) => {
    const rel = below(file, home(env));
    const names = [file, whole(file), target(file), rel, below(file, at)].map((name) => (name === null ? null : diskFold(name)));
    const parts = rel === null ? [] : diskFold(rel).split('/');
    return names.some((name) => name !== null && seen.includes(name)) || parts.slice(1).some((_, i) => seen.includes(parts.slice(0, i + 1).join('/')) && seen.includes(parts.slice(i + 1).join('/')));
  });
}
// What may stand attached after the letters of a short option or of several in one word (-ofile, -uofile).
const attached = (word: string) => Array.from(/^-(\w+)./.exec(word)?.[1] ?? '', (_, i) => word.slice(i + 2)).filter(Boolean);
// Whether a shell command names an owner's file: run inside an owner's folder, where any relative name is one of its files, in its text
// (spells), or by a word of its calls or a redirect's target, whole, after its = or after a short option's letters, from the session's
// folder or one the command's cd calls lead to.
export function namesOwnerFile(text: string, calls: string[][], redirects: string[], cwd: string, env: NodeJS.ProcessEnv): boolean {
  const owned = ownership(env);
  const start = resolve(home(env), expand(cwd, env));
  if (owned(start) || spells(text, start, env)) return true;
  const folders = new Set([start]);
  for (const [name = '', ...args] of calls) {
    if (!['cd', 'pushd'].includes(program(name))) continue;
    const dashes = args.indexOf('--');
    const to = expand(shown((dashes < 0 ? args.find((a) => !a.startsWith('-')) : args[dashes + 1]) ?? '~'), env);
    // cd takes a .. after a link off the path as written, cd -P after following the link: each folder is kept both ways.
    for (const folder of [...folders].flatMap((f) => [resolve(f, to), from(f, to)])) try { if (statSync(folder).isDirectory()) folders.add(folder).add(realpathSync.native(folder)); } catch { /* cd fails there */ }
    if (folders.size > FOLDERS) throw new Error(`its cd calls lead to more than ${FOLDERS} folders`);
  }
  const words = new Set([...calls.flat(), ...redirects].flatMap((w) => { const word = shown(w); return [word, word.slice(word.indexOf('=') + 1), ...attached(word)]; }));
  return [...words].some((word) => { const path = expand(word, env); return path !== '' && [...folders].some((folder) => owned(from(folder, path))); });
}

// The files a file-write tool names: Claude Code's file_path or notebook_path (Antigravity's Path, which its adapter maps to file_path),
// OpenCode's path, and each file of a patch: Codex's apply_patch command or OpenCode's patchText. A patch names a file on an Add, Delete
// or Update header and a rename's target on Move to. The hosts trim the line and the path, Codex by Rust's whitespace, which holds
// U+0085, so the guard trims both as widely; between the colon and the path no line break, so an empty header takes no next line.
const PATCH_FILE = /^[\s\u0085]*\*\*\* (?:Add File|Delete File|Update File|Move to):(?:[^\S\r\n\u2028\u2029]|\u0085)*(.+?)[\s\u0085]*$/gm;
export function writeTargets(toolName: unknown, input: Record<string, unknown>): string[] {
  const patch = toolName === 'apply_patch' ? input['command'] : input['patchText'];
  const paths = [input['file_path'], input['notebook_path'], input['path']].filter((p): p is string => typeof p === 'string');
  return typeof patch === 'string' ? [...paths, ...[...patch.matchAll(PATCH_FILE)].map((m) => m[1]!)] : paths;
}
// Whether a file-write tool's target is an owner's file, by its path from the session's folder. OpenCode names this machine's files
// also as local:/path and local:~/path (its machines flag); a path in another environment is a name in the session's folder here.
export function writesOwnerFile(targets: string[], cwd: string, env: NodeJS.ProcessEnv): boolean {
  const owned = ownership(env);
  return targets.some((t) => owned(from(resolve(cwd), t.replace(/^local:(?=[/~])/, '').replace(/^~(?=\/|$)/, home(env)))));
}
