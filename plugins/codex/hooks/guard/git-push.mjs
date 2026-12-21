import { resolve } from "node:path";
import { gitProgram, hookFreeGit } from "../../core/git.mjs";
import { plainTag } from "./github.mjs";
const VALUES = /* @__PURE__ */ new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);
const ALL_TAGS = ["--tags", "--follow-tags", "--mirror"];
const pushesAllTags = (option) => option.length > 2 && ALL_TAGS.some((name) => name.startsWith(option.split("=", 1)[0]));
let session = ".";
const known = /* @__PURE__ */ new Map();
function folder(path) {
  session = path;
  known.clear();
}
function repositoryFolder(options) {
  return options.reduce((dir, a, i) => {
    if (/^(-C|--git-dir|--work-tree)$/.test(options[i - 1] ?? "")) return resolve(dir, a);
    const [, value] = /^--(?:git-dir|work-tree)=(.*)$/.exec(a) ?? [];
    return value === void 0 ? dir : resolve(dir, value);
  }, session);
}
function isTag(name, dir) {
  if (/[\0$`]/.test(name)) return false;
  const key = JSON.stringify([dir, name]);
  if (!known.has(key)) {
    try {
      hookFreeGit(dir, gitProgram(), 5e3)("show-ref", "--verify", "--quiet", `refs/tags/${name}`);
      known.set(key, true);
    } catch {
      known.set(key, false);
    }
  }
  return known.get(key);
}
const TAGS = /^(?:refs\/)?tags\//;
function kind(word, bare) {
  if (TAGS.test(word)) return { tag: word.replace(TAGS, "") };
  if (word.includes("*")) {
    const fixed = word.slice(0, word.indexOf("*"));
    return ["refs/tags/", "tags/"].some((tags) => tags.startsWith(fixed) || fixed.startsWith(tags)) ? "unread" : "other";
  }
  return word.startsWith("refs/") ? "other" : bare(word);
}
function pushedTags(rest, dir, fresh) {
  const words = [];
  let all = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--") {
      words.push(...rest.slice(i + 1));
      break;
    }
    if (!a.startsWith("-") || a === "-") {
      words.push(a);
      continue;
    }
    if (pushesAllTags(a)) all = true;
    if (VALUES.has(a)) i++;
  }
  const tags = [];
  let unread = all;
  let named = all;
  const take = (ref) => {
    if (ref === "other") return;
    named = true;
    const name = ref === "unread" ? void 0 : plainTag(ref.tag);
    if (name === void 0) unread = true;
    else tags.push(name);
  };
  const bare = (name) => fresh ? "unread" : isTag(name, dir) ? { tag: name } : "other";
  const none = () => "other";
  const specs = words.slice(1);
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i].replace(/^\+/, "");
    if (spec === "tag" && i + 1 < specs.length) {
      take({ tag: specs[++i].replace(/^\+/, "") });
      continue;
    }
    const colon = spec.indexOf(":");
    if (colon < 0) {
      take(kind(spec, bare));
      continue;
    }
    const src = spec.slice(0, colon);
    const dst = spec.slice(colon + 1);
    if (src === "") take(kind(dst, bare));
    else {
      const to = kind(dst, none);
      if (to !== "other" || dst.startsWith("refs/") || dst.includes("*")) take(to);
      else {
        const from = kind(src, bare);
        take(from === "other" ? bare(dst) : from === "unread" ? "unread" : { tag: dst });
      }
    }
  }
  return named ? { tags, unread } : null;
}
export {
  folder,
  pushedTags,
  repositoryFolder
};
