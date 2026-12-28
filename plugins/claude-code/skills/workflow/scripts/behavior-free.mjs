// Usage: node behavior-free.mjs [--changed <base>]
// Run in the task branch's checkout. Exit 0 when the branch's change is behavior-free: every file it changes, committed, staged,
// unstaged or untracked, is a plain prose file (.md, .markdown, .rst, .adoc, mode 100644, not binary) that nothing follows, runs or
// reads. Not so: text agents or tools follow (a path the merge gate keeps for the owner, a skills, agents, commands, references,
// instructions, rules, prompts, templates, hooks, scorers or agent tool folder, an AGENTS, CLAUDE, GEMINI or SKILL file in any variant,
// a changelog or release notes), a path under the config's sensitivePaths, each also through the checkout's links, and a file another
// file names unless that one is plain prose too. Exit 1 with the first such file otherwise, or when nothing changed. Compares with
// --changed <base>, an ancestor of HEAD, else the one merge base with origin's default branch, fetched. Exit 2 on a usage error, a
// base that is no ancestor or several merge bases, or a failed git call. A flow step maps exit 0 to approved, 1 to ok and 2 to fail.
// The verdict holds as far as the checkout and the base passed do: the watcher's flow runs pass the commit the run's worktree started
// at, fetched from the watcher's own clone, after checking the checkout's objects give it the clone's tree. Without --changed, a branch behind origin's default branch, and any checkout with unmerged files, exit 1.
// A low or medium change it passes skips the review (skills/workflow/SKILL.md, builtin/implement-review).
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { extname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveConfig } from "@cedarloom/config/config";
import { branchDiffs, hookFreeGit } from "@cedarloom/shared/git";
import { help } from "@cedarloom/shared/help";
import { ownerOnly, unsafe } from "@cedarloom/watcher/merge-checks";
import { blockedPaths } from "@cedarloom/contracts/owner-paths";
import { escaped } from "@cedarloom/shared/child";
import { OWNER_ONLY, OWNER_ONLY_NAMES } from "@cedarloom/config/policy";
const PROSE = /* @__PURE__ */ new Set([".md", ".markdown", ".rst", ".adoc"]);
const STEERING_NAMES = [...OWNER_ONLY_NAMES, "skills", "agents", "commands", "references", "instructions", "rules", "prompts", "templates", "hooks", "scorers", ".github", ".gitlab", ".gitea", ".forgejo", ".windsurf", ".cline", ".clinerules", ".roo", ".copilot", ".aider", ".continue", ".kiro", ".junie", "agents.md", "agents.override.md", "claude.md", "claude.local.md", "gemini.md", "skill.md", "copilot-instructions.md"];
const STEERING_FILE = /^(?:agents|claude|gemini|skill|copilot-instructions)(?:[.-][^/]*)?\.[a-z]+$|^(?:changelog|changes|history|news|release[-_ ]?notes|releases?)(?:[-_. ][^/]*)?$/i;
const isProse = (path) => PROSE.has(extname(path).toLowerCase());
const fold = (path) => path.normalize("NFKC").toUpperCase().toLowerCase();
const fileName = (path) => path.split("/").at(-1) ?? "";
const plainText = (text) => !text.includes("\0") && !text.includes("\uFFFD");
function follows(path, sensitivePaths, tree) {
  return STEERING_FILE.test(fileName(path).normalize("NFKC")) || ownerOnly({ merge: { ownerOnlyPaths: [...OWNER_ONLY, ...sensitivePaths], ownerOnlyNames: STEERING_NAMES } }, [path], tree).length > 0;
}
function reaches(link, target, path) {
  const parts = target.split("/");
  if (target.startsWith("/") || parts.slice(parts.findIndex((p) => p !== "..")).includes("..")) return true;
  const at = posix.normalize(posix.join(posix.dirname(link), target)).replace(/\/$/, "");
  return at === "." || at === ".." || at.startsWith("../") || fold(path) === fold(at) || fold(path).startsWith(`${fold(at)}/`);
}
function steers(path, sensitivePaths, named, tree = []) {
  if (unsafe([path]).length || /[\p{Cf}\\]/u.test(path) || path.split("/").some((s) => s === "" || s === "." || s === "..")) return "a path no command could quote";
  if (!isProse(path)) return "not a prose file";
  if (follows(path, sensitivePaths, tree)) return "text agents or tools follow, or under sensitivePaths";
  const link = tree.find(([at, read]) => reaches(at, read(), path));
  if (link) return `reached through the link ${escaped(link[0])}`;
  const name = fileName(path);
  if ([.../* @__PURE__ */ new Set([name, name.normalize("NFKC")])].some(named)) return "named by another file of the repository, which may read it";
  return null;
}
function main(args) {
  const usage = () => {
    console.error("usage: node behavior-free.mjs [--changed <base>]");
    return 2;
  };
  let parsed;
  try {
    parsed = parseArgs({ args, options: { changed: { type: "string" } } });
  } catch {
    return usage();
  }
  const given = parsed.values.changed;
  if (given !== void 0 && (!given || given.startsWith("-"))) return usage();
  const top = hookFreeGit(process.cwd(), void 0, 12e4)("rev-parse", "--show-toplevel").replace(/\n$/, "");
  const git = hookFreeGit(top, void 0, 12e4, { GIT_LITERAL_PATHSPECS: "1" });
  let base;
  if (given) {
    base = git("rev-parse", "--verify", "--quiet", `${given}^{commit}`).trim();
    try {
      git("merge-base", "--is-ancestor", base, "HEAD");
    } catch {
      throw new Error(`${given} is not an ancestor of HEAD`);
    }
  } else {
    git("fetch", "--quiet", "origin", "HEAD");
    const bases = git("merge-base", "--all", "HEAD", "FETCH_HEAD").trim().split("\n").filter(Boolean);
    if (bases.length !== 1) throw new Error(`HEAD and origin's default branch have ${bases.length} merge bases; pass --changed <base>`);
    base = bases[0];
    try {
      git("merge-base", "--is-ancestor", "FETCH_HEAD", "HEAD");
    } catch {
      console.log("behind origin's default branch: merge it in");
      return 1;
    }
  }
  if (git("ls-files", "-u", "-z")) {
    console.log("unmerged files in the index");
    return 1;
  }
  const why = /* @__PURE__ */ new Map();
  const note = (path, reason) => {
    if (!why.get(path)) why.set(path, reason);
  };
  for (const range of branchDiffs(base)) {
    const raw = git("diff", "--raw", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", ...range).split("\0");
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const [oldMode = "", newMode = ""] = (raw[i] ?? "").slice(1).split(" ");
      note(raw[i + 1] ?? "", [oldMode, newMode].every((m) => m === "000000" || m === "100644") ? null : `not a plain file (mode ${oldMode} to ${newMode})`);
    }
    for (const line of git("diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", ...range).split("\0")) {
      const [added, , path] = line.split("	");
      if (path) note(path, added === "-" && isProse(path) ? "a binary file" : null);
    }
  }
  for (const path of git("ls-files", "-z", "--others", "--exclude-standard").split("\0").filter(Boolean)) {
    const stat = path.endsWith("/") ? void 0 : lstatSync(join(top, path));
    note(path, !stat?.isFile() ? "not a plain file" : stat.mode & 73 ? "an executable file" : null);
  }
  why.delete("");
  for (const [path, kind] of why) {
    if (kind || !isProse(path)) continue;
    const stored = [`HEAD:${path}`, `:0:${path}`].filter((spec) => {
      try {
        git("cat-file", "-e", spec);
        return true;
      } catch {
        return false;
      }
    });
    const versions = [...stored.map((spec) => git("cat-file", "blob", spec)), ...existsSync(join(top, path)) ? [readFileSync(join(top, path), "utf8")] : []];
    if (!versions.every(plainText)) why.set(path, "a binary file");
  }
  if (!why.size) {
    console.log("no change");
    return 1;
  }
  const resolved = resolveConfig({ project: top });
  const sensitivePaths = [...resolved.sensitivePaths, ...blockedPaths(resolved.ownerPaths)];
  const tree = git("ls-files", "-s", "-z").split("\0").filter((e) => e.startsWith("120000 ")).map((e) => {
    const [meta = "", path = ""] = e.split("	");
    let target;
    return [path, () => target ??= git("cat-file", "blob", meta.split(" ")[1] ?? "")];
  });
  const named = (name) => {
    let out = "";
    try {
      out = git("grep", "--untracked", "--text", "-l", "-z", "-i", "-F", "-e", name);
    } catch (e) {
      if (e.status !== 1) throw e;
    }
    return out.split("\0").some((f) => f && (!isProse(f) || follows(f, sensitivePaths, tree) || tree.some(([at, read]) => reaches(at, read(), f))));
  };
  for (const [path, kind] of why) {
    const reason = kind ?? steers(path, sensitivePaths, named, tree);
    if (reason) {
      console.log(`${escaped(path)}: ${reason}`);
      return 1;
    }
  }
  console.log(`behavior-free: ${why.size} prose file${why.size === 1 ? "" : "s"}`);
  return 0;
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    for (const line of String(e.stderr || e.message).trim().split("\n")) console.error(escaped(line));
    process.exitCode = 2;
  }
}
export {
  steers
};
