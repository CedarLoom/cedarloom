import {
  globMatcher
} from "./WN3UAKDG.mjs";

// node_modules/@cedarloom/config/src/guard-patterns.mjs
var commands = (...globs) => globs.map((command) => ({ command }));
var routes = (...globs) => globs.map((route) => ({ route }));
var mutations = (...globs) => globs.map((mutation) => ({ mutation }));
var compiled = /* @__PURE__ */ new Map();
function fits(glob, text) {
  if (!/[*?]/.test(glob)) return glob === text;
  let matcher = compiled.get(glob);
  if (!matcher) {
    const parts = glob.split(/(?<=^|[^*]\/)\*\*(?=\/)|\*\*\/|[*?]/), whole = globMatcher(glob);
    matcher = (name) => parts.every((part) => `/${name}`.includes(part)) && whole(name);
    compiled.set(glob, matcher);
  }
  return matcher(text);
}
var commandIn = (patterns, words, options = []) => patterns.some((p) => "command" in p && p.command.split(" ").every((glob, i) => Boolean(words[i]) && fits(glob, words[i])) && (p.option === void 0 || options.some((option) => fits(p.option, option))));
var paths = /* @__PURE__ */ new Map();
var reads = /* @__PURE__ */ new Map();
var pathOf = (parts) => parts.map((part) => part.includes("/") ? part.replaceAll("/", "%2f") : part).join("/");
function routeIn(patterns, method, path) {
  const verb = method === "HEAD" ? "GET" : method;
  const found = paths.get(path) ?? /* @__PURE__ */ new Map();
  paths.set(path, found);
  return patterns.some((p) => {
    if (!("route" in p) || !(p.method === void 0 ? verb !== "GET" : fits(p.method, verb))) return false;
    const hit = found.get(p.route) ?? fits(p.route, p.route.endsWith("/**") ? `${path}/` : path);
    found.set(p.route, hit);
    return hit;
  });
}
function read(text) {
  const known = reads.get(text) ?? { words: new Set(text.match(/\w+/g)), found: /* @__PURE__ */ new Map() };
  reads.set(text, known);
  return known;
}
function mutationIn(patterns, texts) {
  const all = texts.map(read);
  return all.some(({ words }) => words.has("mutation")) && all.some(({ words, found }) => {
    const hit = found.get(patterns) ?? patterns.some((p) => "mutation" in p && (words.has(p.mutation) || p.mutation.includes("*") && [...words].some((word) => fits(p.mutation, word))));
    found.set(patterns, hit);
    return hit;
  });
}

export {
  commands,
  routes,
  mutations,
  commandIn,
  pathOf,
  routeIn,
  mutationIn
};
