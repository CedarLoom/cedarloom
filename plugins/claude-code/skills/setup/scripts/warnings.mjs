import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { program } from "@cedarloom/shared/git";
import { resolveConfig } from "@cedarloom/config/config";
import { hosted, hostProgram, runner } from "@cedarloom/providers/registry";
import { REPO_NAME } from "@cedarloom/contracts/names";
import { help } from "@cedarloom/shared/help";
function matcher(pattern, defaultBranch) {
  if (pattern === "~ALL") return () => true;
  if (pattern === "~DEFAULT_BRANCH") return (ref) => ref === `refs/heads/${defaultBranch}`;
  const source = pattern.replace(/\*\*\/|\*+|\?|\[[^\]]*\]|[^]/g, (t, at) => {
    if (t === "**/") return at === 0 || pattern[at - 1] === "/" ? "(?:[^/]*/)*" : "[^/]*/";
    if (t[0] === "*") return "[^/]*";
    if (t === "?") return "[^/]";
    if (t.length > 1) return `(?!/)[${t.slice(1, -1).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`;
    return t.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  });
  let re;
  try {
    re = new RegExp(`^${source}$`);
  } catch {
    return () => false;
  }
  return (ref) => re.test(ref);
}
function ruleTypes({ rulesets, defaultBranch }, target, ref) {
  const covers = (patterns) => patterns.some((p) => matcher(p, defaultBranch)(ref));
  const active = rulesets.filter((r) => r.active && !r.bypassed && r.target === target && covers(r.include) && !covers(r.exclude));
  return new Set(active.flatMap((r) => r.rules));
}
function warnings(facts) {
  const found = [];
  if (facts.admin) found.push(`Your gh login is an admin of ${facts.repo}: a session under it can change settings, rulesets and protected refs that the guard does not recognize. Give agents a login with write access.`);
  if (facts.tag !== void 0) {
    const types = ruleTypes(facts, "tag", `refs/tags/${facts.tag}`);
    if (!types.has("deletion") || !types.has("update")) found.push(`No active ruleset of ${facts.repo} blocks deleting and moving the release tag ${facts.tag}: add a tag ruleset with "Restrict deletions" and "Restrict updates".`);
  }
  if (facts.stable) {
    const types = ruleTypes(facts, "branch", "refs/heads/stable");
    if (!types.has("deletion") || !types.has("non_fast_forward")) found.push(`No active ruleset of ${facts.repo} blocks force pushes to and deletion of the branch stable: add a branch ruleset with "Restrict deletions" and "Block force pushes".`);
  }
  return found;
}
const providerWarnings = ({ providers, experimental }) => experimental.map((c) => `The ${c} provider ${providers[c]} is experimental: CedarLoom has not run it against a live account.`);
const sandboxWarnings = ({ sandbox, workers }) => workers?.antigravityToken ? [`Antigravity workers in a ${sandbox === "podman" || sandbox === "docker" ? sandbox : "podman or docker"} sandbox (workers.antigravityToken) are experimental: CedarLoom has not confirmed a full headless run to a commit against a billed Gemini API key.`] : [];
const rosettaWarnings = (machines) => machines.filter((m) => m.Rosetta !== true).map((m) => `The Podman machine ${m.Name ?? "(unnamed)"} runs without Rosetta, so amd64 containers run under qemu emulation: set rosetta = true under [machine] in containers.conf, then restart the machine.`);
const firstLine = (e) => (e.stderr || e.message || "").split("\n")[0]?.replace(/[\p{Cc}\p{Cf}]/gu, "?") ?? "";
function gather(repo, repository) {
  const failed = [];
  const read = (what, get, fallback) => {
    try {
      return get();
    } catch (e) {
      failed.push(`Could not read ${what} of ${repo} (${firstLine(e)}): check it on GitHub.`);
      return fallback;
    }
  };
  const meta = read("the repository", () => repository.repository(repo), { admin: false, defaultBranch: "" });
  const rulesets = read("the rulesets", () => repository.rulesets(repo), []);
  const stable = read("the branch stable", () => repository.branchHead(repo, "stable") !== null, true);
  const tag = read("the newest release", () => repository.latestRelease(repo) ?? void 0, void 0);
  return { facts: { repo, ...meta, rulesets, stable, tag }, failed };
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  const [repo, ...rest] = process.argv.slice(2);
  if (!repo || !REPO_NAME.test(repo) || rest.length) {
    console.error("usage: node warnings.mjs <owner/repo>");
    process.exitCode = 2;
  } else {
    const hosts = [];
    let providers = { repository: "github", issues: "github" };
    try {
      const config = resolveConfig({ project: null, repo });
      providers = config.providers;
      hosts.push(...providerWarnings(config), ...sandboxWarnings(config));
    } catch (e) {
      hosts.push(`Could not read the providers of ${repo} (${firstLine(e)}): run cedarloom config show.`);
    }
    const bin = hostProgram("repository", providers.repository);
    if (!bin) {
      console.error(`${providers.repository} CLI is not in an absolute folder of PATH`);
      process.exitCode = 2;
    } else {
      const { facts, failed } = gather(repo, hosted(providers, runner({ program: bin, timeout: 6e4, maxBuffer: 1 << 20 })).repository);
      const machine = [];
      const podman = process.platform === "darwin" && process.arch === "arm64" ? program("podman") : void 0;
      if (podman) {
        const run = (args) => JSON.parse(execFileSync(podman, ["machine", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true, timeout: 6e4, killSignal: "SIGKILL" }));
        try {
          const names = (run(["list", "--format", "json"]) ?? []).filter((m) => m.VMType === "applehv").map((m) => m.Name);
          if (names.length) machine.push(...rosettaWarnings(run(["inspect", ...names])));
        } catch (e) {
          machine.push(`Could not read the Podman machines (${firstLine(e)}): check that they run with Rosetta.`);
        }
      }
      for (const line of [...failed, ...warnings(facts), ...hosts, ...machine]) console.log(line);
    }
  }
}
export {
  rosettaWarnings,
  sandboxWarnings,
  warnings
};
