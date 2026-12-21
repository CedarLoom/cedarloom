import { isDeepStrictEqual } from "node:util";
const under = (file, entry) => {
  const folder = entry.replace(/\/$/, "");
  return file === folder || file.startsWith(`${folder}/`);
};
const fold = (path) => path.normalize("NFKC").toUpperCase().toLowerCase();
const CONTAINER = /^(\.env.*|.*(dockerfile|containerfile).*|.*compose.*\.ya?ml)$/;
const LEFTHOOK = /^\.?lefthook(-local)?\.(ya?ml|toml|jsonc?)$/;
const named = (paths, names, containers = true) => {
  const entries = paths.map(fold), segments = names.map(fold);
  return (file) => {
    const path = fold(file), parts = path.split("/");
    return entries.some((entry) => under(path, entry)) || parts.some((segment) => segments.includes(segment)) || containers && [CONTAINER, LEFTHOOK].some((re) => re.test(parts.at(-1) ?? ""));
  };
};
const HOPS = 40;
const STEPS = 1e5;
function walk(entries, isNamed, tree) {
  const links = /* @__PURE__ */ new Map();
  for (const [path, read] of tree) {
    let target;
    const key = fold(path);
    links.set(key, [...links.get(key) ?? [], { path, read: () => target ??= read() }]);
  }
  const walked = /* @__PURE__ */ new Set(), reached = /* @__PURE__ */ new Set(), seen = /* @__PURE__ */ new Map();
  let steps = 0;
  const go = (parts, rest, hops, above) => {
    const state = `${above}\0${fold(parts.join("/"))}\0${rest.join("/")}`;
    if ((seen.get(state) ?? Infinity) <= hops) return;
    seen.set(state, hops);
    for (let i = 0; i < rest.length; i++) {
      if (++steps > STEPS) {
        reached.add("");
        return;
      }
      const part = rest[i] ?? "";
      if (part === "" || part === ".") continue;
      if (part === "..") {
        if (parts.length) parts = parts.slice(0, -1);
        else above++;
        continue;
      }
      if (above) {
        above--;
        continue;
      }
      parts = [...parts, part];
      const key = fold(parts.join("/"));
      walked.add(key);
      for (const link of hops < HOPS ? links.get(key) ?? [] : []) {
        const target = link.read().split("/");
        if (target[0] !== "") go(parts.slice(0, -1), [...target, ...rest.slice(i + 1)], hops + 1, above);
        else for (let j = 1; j < target.length; j++) go([], [...target.slice(j), ...rest.slice(i + 1)], hops + 1, 0);
      }
    }
    if (!above) reached.add(fold(parts.join("/")));
  };
  const started = /* @__PURE__ */ new Set();
  const paths = tree.map(([path]) => [path, fold(path)]);
  let todo = [...entries, ...paths.map(([path]) => path).filter(isNamed)];
  while (todo.length && !reached.has("")) {
    for (const path of todo) if (!started.has(path)) {
      started.add(path);
      go([], path.replace(/\/$/, "").split("/"), 0, 0);
    }
    todo = paths.filter(([path, key]) => !started.has(path) && [...reached].some((r) => under(key, r))).map(([path]) => path);
  }
  return { walked: [...walked], reached: [...reached] };
}
function ownerOnly(policy, files, tree) {
  const { ownerOnlyPaths, ownerOnlyNames, ownerOnlyContainers } = policy.merge;
  const isNamed = named(ownerOnlyPaths, ownerOnlyNames, ownerOnlyContainers);
  const { walked, reached } = walk(ownerOnlyPaths, named([], ownerOnlyNames, ownerOnlyContainers), tree);
  return files.filter((file) => {
    const path = fold(file);
    return isNamed(file) || reached.some((r) => r === "" || under(path, r)) || walked.some((w) => under(w, path));
  });
}
const unsafe = (files) => files.filter((file) => /['\p{Cc}\p{Zl}\p{Zp}]/u.test(file));
const isManifest = (path) => fold(path.split("/").at(-1) ?? "") === "package.json";
const RUNS = ["scripts", "pnpm"];
const parsed = (text) => {
  if (text === null) return {};
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ""));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};
function linkedManifests(files, tree) {
  const links = new Set(tree.map(([path]) => fold(path)));
  const { walked, reached } = walk([], isManifest, tree);
  return files.filter((file) => {
    const path = fold(file);
    return links.has(path) || !isManifest(file) && (reached.some((r) => r === "" || under(path, r)) || walked.some((w) => under(w, path)));
  });
}
function manifestChanges(files, read) {
  const checks = /* @__PURE__ */ new Map();
  for (const f of files) {
    if (f.previousPath !== null && f.previousPath !== f.path) checks.set(f.previousPath, f.status === "renamed" || checks.get(f.previousPath) === true);
    checks.set(f.path, f.status === "removed");
  }
  return [...checks].filter(([path]) => isManifest(path)).flatMap(([path, gone]) => {
    const { base, head } = read(path);
    if (!gone && head === null) return [`${path} is no file at the head`];
    const before = parsed(base), after = parsed(gone ? null : head);
    if (before === null || after === null) return [`${path} does not parse`];
    const changed = RUNS.filter((key) => !isDeepStrictEqual(before[key], after[key]));
    return changed.length ? [`${path} ${changed.join(" and ")}`] : [];
  });
}
const DEPENDENCIES = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides", "resolutions"];
function specs(manifest) {
  const found = /* @__PURE__ */ new Map();
  const walk2 = (value, path) => {
    for (const [name, spec] of Object.entries(value)) {
      const at = path ? `${path}>${name}` : name;
      if (spec !== null && typeof spec === "object") walk2(spec, at);
      else found.set(at, [...found.get(at) ?? [], typeof spec === "string" ? spec : ""]);
    }
  };
  for (const key of DEPENDENCIES) {
    const section = manifest[key];
    if (section !== null && typeof section === "object") walk2(section, "");
  }
  return found;
}
const source = (spec) => spec !== "" && !/[:/\\]/.test(spec) && !/^\.|\.(tgz|tar|tar\.gz)$/i.test(spec) ? "registry" : spec;
const PACKAGE = /^(@[a-z0-9._~-]+\/)?[a-z0-9._~-]+$/;
function addedDependencies(files, read) {
  return files.filter((f) => f.status !== "removed" && isManifest(f.path)).flatMap(({ path, previousPath }) => {
    const [base, head] = [read(previousPath ?? path).base, read(path).head];
    const before = parsed(base), after = parsed(head);
    if (before === null || after === null || head === null) return [];
    const known = specs(before);
    const moved = (spec, base2) => source(spec) !== "registry" && !base2.some((b) => source(b) === source(spec));
    const added = [...specs(after)].filter(([name, all]) => !known.has(name) || all.some((spec) => moved(spec, known.get(name) ?? [])));
    const plain = added.filter(([name, all]) => PACKAGE.test(name) && all.every((spec) => source(spec) === "registry")).map(([name]) => name);
    return added.length ? [{ path, names: added.map(([name]) => name), plain }] : [];
  });
}
export {
  addedDependencies,
  isManifest,
  linkedManifests,
  manifestChanges,
  ownerOnly,
  unsafe
};
