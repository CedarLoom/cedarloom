import { lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { ownerFiles, ownerFolders } from "../../core/state.mjs";
import { diskFold } from "../../shared/fold.mjs";
import { program, shown } from "./categories.mjs";
const home = (env) => env["HOME"] || homedir();
const expand = (word, env) => word.replace(/^~(?=\/|$)/, home(env)).replace(/\$(?:\{(\w+)(?:(:?[-+=])((?:\$\{[^{}]*\}|[^}])*)|[%#/^,:@][^}]*)?\}|(\w+))/g, (text, braced, how, other = "", plain) => {
  const name = braced ?? plain ?? "";
  const value = name === "HOME" ? home(env) : env[name];
  if (how?.endsWith("+")) return value ? expand(other, env) : "";
  return value || (how === void 0 ? text : expand(other, env));
});
const from = (folder, path) => isAbsolute(path) ? path : `${folder}/${path}`;
const HOPS = 40;
const LONGEST = 2 * 4096;
const FOLDERS = 200;
const LOOKS = 5e4;
function disk() {
  const looks = /* @__PURE__ */ new Map();
  const look = (path) => {
    let found = looks.get(path);
    if (!found) {
      if (looks.size >= LOOKS) throw new Error(`it names more than ${LOOKS} paths`);
      found = { id: null, to: null };
      try {
        const at = statSync(path, { bigint: true, throwIfNoEntry: false });
        if (at) found.id = `${at.dev}:${at.ino}`;
        else if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) found.to = readlinkSync(path);
      } catch {
      }
      looks.set(path, found);
    }
    return found;
  };
  const walk = (path, rest = "", hops = 0) => {
    const out = [];
    for (let at = path; ; at = dirname(at)) {
      const { id, to } = look(at);
      if (basename(at) === "..") {
        if (id === null) return out;
        at = realpathSync.native(at);
      }
      if (id !== null) out.push(id + rest);
      else if (to !== null && hops < HOPS) out.push(...walk(from(dirname(at), to), rest, hops + 1));
      if (dirname(at) === at) return out;
      if (basename(at) !== ".") rest = `/${diskFold(basename(at))}${rest}`;
    }
  };
  const kept = /* @__PURE__ */ new Map();
  return (path) => {
    let keys = kept.get(path);
    if (!keys) kept.set(path, keys = [.../* @__PURE__ */ new Set([path, resolve(path)])].filter((p) => p.length <= LONGEST).flatMap((p) => walk(p)));
    return keys;
  };
}
function identity(files, folders, keys) {
  const known = (paths) => new Set(paths.flatMap((path) => [path, whole(path)]).flatMap(keys));
  const file = known(files), folder = [...known(folders)], all = [...file, ...folder];
  return {
    is: (path) => keys(path).some((key) => file.has(key) || folder.some((f) => key === f || key.startsWith(`${f}/`))),
    holds: (path) => keys(path).some((key) => all.some((k) => k.startsWith(`${key}/`)))
  };
}
const XDG_NAMES = [/(?:\.config|xdg_config_home)\}?\/cedarloom\/cedarloom\.json/i, /(?:\.config|xdg_config_home)\}?\/cedarloom\/flows(?![\w.-])/i, /(?:\.local\/state|xdg_state_home)\}?\/cedarloom\/watcher\/overrides\.json/i, /(?:\.local\/state|xdg_state_home)\}?\/cedarloom\/extensions(?![\w.-])/i];
const below = (path, folder) => {
  const rel = relative(folder, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : null;
};
const whole = (path) => {
  try {
    return realpathSync.native(path);
  } catch {
    try {
      return resolve(realpathSync.native(dirname(path)), basename(path));
    } catch {
      return path;
    }
  }
};
const target = (path) => {
  try {
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return null;
  }
};
function spells(text, at, env) {
  const seen = diskFold(text);
  return XDG_NAMES.some((name) => name.test(seen)) || [...ownerFiles(env), ...ownerFolders(env)].some((file) => {
    const rel = below(file, home(env));
    const names = [file, whole(file), target(file), rel, below(file, at)].map((name) => name === null ? null : diskFold(name));
    const parts = rel === null ? [] : diskFold(rel).split("/");
    return names.some((name) => name !== null && seen.includes(name)) || parts.slice(1).some((_, i) => seen.includes(parts.slice(0, i + 1).join("/")) && seen.includes(parts.slice(i + 1).join("/")));
  });
}
const attached = (word) => Array.from(/^-(\w+)./.exec(word)?.[1] ?? "", (_, i) => word.slice(i + 2)).filter(Boolean);
function namesOwnerFile(text, calls, redirects, cwd, env, keys) {
  const owner = identity(ownerFiles(env), ownerFolders(env), keys);
  const start = resolve(home(env), expand(cwd, env));
  if (owner.is(start) || spells(text, start, env)) return true;
  const folders = commandFolders(calls, start, env);
  const words = new Set([...calls.flat(), ...redirects].flatMap((w) => {
    const word = shown(w);
    return [word, word.slice(word.indexOf("=") + 1), ...attached(word)];
  }));
  return [...words].some((word) => {
    const path = expand(word, env);
    return path !== "" && folders.some((folder) => owner.is(from(folder, path)));
  }) || calls.some((call) => {
    const { gone, made } = places(call, folders, env);
    return [...gone, ...made].some((path) => owner.is(path) || owner.holds(path));
  });
}
const cdTarget = ([name = "", ...args], env) => {
  if (!["cd", "pushd"].includes(program(name))) return null;
  const dashes = args.indexOf("--");
  return expand(shown((dashes < 0 ? args.find((a) => !a.startsWith("-")) : args[dashes + 1]) ?? "~"), env);
};
function commandFolders(calls, start, env) {
  const folders = /* @__PURE__ */ new Set([start]);
  for (const call of calls) {
    const to = cdTarget(call, env);
    if (to === null) continue;
    for (const folder of [...folders].flatMap((f) => [resolve(f, to), from(f, to)])) try {
      if (statSync(folder).isDirectory()) folders.add(folder).add(realpathSync.native(folder));
    } catch {
    }
    if (folders.size > FOLDERS) throw new Error(`its cd calls lead to more than ${FOLDERS} folders`);
  }
  return [...folders];
}
const REMOVES = /* @__PURE__ */ new Set(["mv", "rm", "rmdir", "unlink", "trash"]);
const PUTS = /* @__PURE__ */ new Set(["mv", "cp", "ln", "install", "rsync", "ditto"]);
const EDITS = /* @__PURE__ */ new Set(["tee", "touch", "truncate", "dd", "sponge", "patch", "shred"]);
const IN_PLACE = /* @__PURE__ */ new Set(["sed", "gsed", "perl", "ruby"]);
function places([name = "", ...args], folders, env) {
  const run = program(name);
  const words = args.map((w) => expand(shown(w), env));
  const operands = words.filter((w) => w !== "" && !w.startsWith("-"));
  const paths = (list) => folders.flatMap((folder) => list.map((path) => from(folder, path)));
  if (EDITS.has(run) || IN_PLACE.has(run) && words.some((w) => /^(?:-\w*i|--in-place)/.test(w))) return { gone: [], made: paths(operands.map((w) => run === "dd" ? w.replace(/^of=/, "") : w)) };
  if (!PUTS.has(run)) return { gone: REMOVES.has(run) ? paths(operands) : [], made: [] };
  const into = words.flatMap((w, i) => /^(?:-t|--target-directory)$/.test(w) ? [words[i + 1] ?? ""] : /^(?:-t|--target-directory=)(.+)$/.exec(w)?.slice(1) ?? []).at(-1);
  const sources = into === void 0 ? operands.slice(0, Math.max(1, operands.length - 1)) : operands.filter((w) => w !== into);
  const to = into ?? (operands.length > 1 ? operands.at(-1) : run === "ln" ? "." : void 0);
  const letter = (letters) => words.some((w) => letters.test(w));
  const instead = run === "ditto" || run !== "rsync" && letter(/^(?:-\w*T|--no-target-directory$)/);
  const slash = run === "rsync" || run === "cp" && process.platform !== "linux";
  const overLink = run === "ln" && letter(/^(?:-\w*[nh]|--no-dereference$)/);
  const made = to === void 0 ? [] : paths([to]).flatMap((target2) => {
    let folder = false;
    try {
      folder = !instead && statSync(target2).isDirectory() && !(overLink && lstatSync(target2).isSymbolicLink());
    } catch {
    }
    return sources.flatMap((source) => {
      const contents = /(?:^|\/)\.{1,2}$/.test(source) || slash && source.endsWith("/");
      return [...folder && !contents ? [] : [target2], ...contents ? [] : [`${target2}/${basename(source)}`]];
    });
  });
  return { gone: run === "mv" ? paths(sources) : [], made };
}
const PATCH_FILE = /^[\s\u0085]*\*\*\* (Add File|Delete File|Update File|Move to):(?:[^\S\r\n\u2028\u2029]|\u0085)*(.+?)[\s\u0085]*$/gm;
function writeTargets(toolName, input) {
  const patch = toolName === "apply_patch" ? input["command"] : input["patchText"];
  const paths = [input["file_path"], input["notebook_path"], input["path"]].filter((p) => typeof p === "string");
  return typeof patch === "string" ? [...paths, ...[...patch.matchAll(PATCH_FILE)].map((m) => m[2])] : paths;
}
function writesOwnerFile(targets, cwd, env, keys) {
  const owner = identity(ownerFiles(env), ownerFolders(env), keys);
  return targets.some((t) => owner.is(toolPath(t, cwd, env)));
}
const toolPath = (target2, cwd, env) => from(resolve(cwd), target2.replace(/^local:(?=[/~])/, "").replace(/^~(?=\/|$)/, home(env)));
export {
  PATCH_FILE,
  cdTarget,
  commandFolders,
  disk,
  expand,
  from,
  home,
  identity,
  namesOwnerFile,
  places,
  toolPath,
  whole,
  writeTargets,
  writesOwnerFile
};
