// What setup finds on this machine and in the repository, and the install command for each missing or outdated tool, as JSON
// (docs/decisions/0016-guided-setup.md). It reads only. The Node.js ranges and the app's newest version come from npm's
// registry: offline, each is null, and so is whether Node.js meets a range.
// Usage: node detect.mjs [<repository folder>]
// Exit 0 with the report on stdout, 2 usage error.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { organizationRules, originRepo, resolveConfig } from "@cedarloom/config/config";
import { AGENTS, HOSTS } from "@cedarloom/hosts/registry";
import { program } from "@cedarloom/shared/git";
import { help } from "@cedarloom/shared/help";
const AGENT_PROGRAMS = AGENTS.map((a) => HOSTS[a].program);
const TOOLS = ["podman", "docker", "devcontainer", "srt", "gh", "glab", "tea", "fj", "az"];
const MANAGERS = [
  { name: "fnm", owns: /[/\\]fnm[/\\]/, install: "fnm install --lts && fnm default lts-latest" },
  { name: "volta", owns: /[/\\]\.volta[/\\]/, install: "volta install node@lts" },
  { name: "mise", owns: /[/\\]mise[/\\]/, install: "mise use --global node@lts" },
  { name: "nvm", owns: /[/\\]\.nvm[/\\]/, install: "nvm install --lts && nvm alias default 'lts/*'" },
  { name: "brew", owns: /[/\\](?:Cellar|homebrew|linuxbrew)[/\\]/i, install: "brew install node", upgrade: "brew upgrade" }
];
const FILES = ["AGENTS.md", "CLAUDE.md", "cedarloom.json", ".github/ISSUE_TEMPLATE", "release-please-config.json"];
const parse = (v) => {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(v.trim());
  return m ? { version: [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)], partial: m[3] === void 0 } : null;
};
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
function satisfies(version, range) {
  const v = parse(version);
  if (!v || v.partial) return null;
  let known = true;
  const met = range.split("||").some((set) => set.trim().split(/\s+/).filter(Boolean).every((c) => {
    const m = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(c);
    const to = m && parse(m[2] ?? "");
    if (!m || !to || to.partial && m[1] !== ">=" && m[1] !== "<") {
      known = false;
      return false;
    }
    const d = cmp(v.version, to.version);
    switch (m[1]) {
      case ">=":
        return d >= 0;
      case "<=":
        return d <= 0;
      case ">":
        return d > 0;
      case "<":
        return d < 0;
      case "^":
        return d >= 0 && v.version[0] === to.version[0];
      case "~":
        return d >= 0 && v.version[0] === to.version[0] && v.version[1] === to.version[1];
      default:
        return d === 0;
    }
  }));
  return met ? true : known ? false : null;
}
const older = (a, b) => {
  const x = parse(a);
  const y = parse(b);
  return !x || !y ? null : cmp(x.version, y.version) < 0;
};
function report(f) {
  const meets = { cli: f.ranges.cli === null ? null : satisfies(f.node, f.ranges.cli), app: f.ranges.app === null ? null : satisfies(f.node, f.ranges.app) };
  const owner = MANAGERS.find((m) => f.managers.includes(m.name) && m.owns.test(f.execPath));
  const manager = owner ?? MANAGERS.find((m) => f.managers.includes(m.name));
  const formula = /[/\\]Cellar[/\\](node(?:@\d+)?)[/\\]/.exec(f.execPath)?.[1] ?? "node";
  const nodeCommand = (owner?.upgrade ? `${owner.upgrade} ${formula}` : manager?.install) ?? "https://nodejs.org/en/download";
  const cliInstall = f.cli === null || older(f.cli, f.plugin) !== false ? `npm install --global @cedarloom/cli@${f.plugin}` : older(f.plugin, f.cli) ? "cedarloom update" : void 0;
  const appInstall = f.app === null || f.appLatest !== null && older(f.app, f.appLatest) ? `npm install --global @cedarloom/app${f.appLatest ? `@${f.appLatest}` : ""}` : void 0;
  return {
    node: { version: f.node, ranges: f.ranges, meets, ...meets.cli === false ? { install: nodeCommand } : {} },
    cli: { version: f.cli, plugin: f.plugin, ...cliInstall ? { install: cliInstall } : {} },
    app: { version: f.app, latest: f.appLatest, ...appInstall ? { install: appInstall } : {}, ...meets.app === false ? { nodeInstall: nodeCommand } : {} },
    agents: Object.fromEntries(AGENT_PROGRAMS.map((a) => [a, f.programs[a]])),
    containers: { podman: f.programs.podman, docker: f.programs.docker, devcontainerCli: f.programs.devcontainer, config: f.devcontainer },
    sandbox: "error" in f.config ? null : { value: f.config.sandbox, srt: f.programs.srt },
    tracker: "error" in f.config ? null : { ...f.config.providers, cli: { gh: f.programs.gh, glab: f.programs.glab, tea: f.programs.tea, fj: f.programs.fj, az: f.programs.az } },
    reviewBots: "error" in f.config ? null : f.config.reviewBots,
    rules: "error" in f.config ? null : { feature: f.config.rules, extra: f.config.rulesExtra },
    repo: "error" in f.config ? null : f.config.repo,
    files: f.files,
    ..."error" in f.config ? { configError: f.config.error } : {}
  };
}
const output = (file, args, timeout = 2e4) => {
  try {
    return execFileSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout, killSignal: "SIGKILL", windowsHide: true }).trim() || null;
  } catch (e) {
    const stdout = e.stdout;
    return typeof stdout === "string" ? stdout.trim() || null : null;
  }
};
function devcontainerConfig(root) {
  for (const f of [".devcontainer/devcontainer.json", ".devcontainer.json"]) if (existsSync(join(root, f))) return f;
  let names = [];
  try {
    names = readdirSync(join(root, ".devcontainer")).sort();
  } catch {
  }
  return names.map((n) => `.devcontainer/${n}/devcontainer.json`).find((f) => existsSync(join(root, f))) ?? null;
}
function gather(root) {
  const plugin = String(JSON.parse(readFileSync(fileURLToPath(new URL("../../../release.json", import.meta.url)), "utf8")).version);
  const npm = program("npm");
  const view = (...args) => npm ? output(npm, ["view", ...args]) : null;
  const cedarloom = program("cedarloom");
  let app = null;
  try {
    const listed = npm ? JSON.parse(output(npm, ["ls", "--global", "--json", "--depth=0", "@cedarloom/app"]) ?? "{}") : {};
    app = listed.dependencies?.["@cedarloom/app"]?.version ?? null;
  } catch {
  }
  let config;
  try {
    const repo = originRepo(root) ?? null;
    const c = resolveConfig({ project: root, repo: repo ?? void 0 });
    const org = organizationRules();
    config = { repo, sandbox: c.sandbox, providers: c.providers, reviewBots: c.sources["reviewBots.logins"] === "default" ? [] : c.reviewBots.logins, rules: c.features.rules, rulesExtra: org !== void 0 && !("error" in org) };
  } catch (e) {
    config = { error: (e.message.split("\n")[0] ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "?") };
  }
  const nvm = process.env["NVM_DIR"];
  return {
    node: process.versions.node,
    execPath: process.execPath,
    plugin,
    ranges: { cli: view(`@cedarloom/cli@${plugin}`, "engines.node"), app: view("@cedarloom/app", "engines.node") },
    cli: cedarloom ? output(cedarloom, ["--version"])?.split("\n")[0] ?? null : null,
    app,
    appLatest: view("@cedarloom/app", "version"),
    managers: MANAGERS.map((m) => m.name).filter((name) => name === "nvm" ? Boolean(nvm && existsSync(join(nvm, "nvm.sh"))) : Boolean(program(name))),
    programs: Object.fromEntries([...AGENT_PROGRAMS, ...TOOLS].map((p) => [p, Boolean(program(p))])),
    devcontainer: devcontainerConfig(root),
    files: Object.fromEntries(FILES.map((f) => [f, existsSync(join(root, f))])),
    config
  };
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  const [root = ".", ...rest] = process.argv.slice(2);
  if (rest.length || root.startsWith("-")) {
    console.error("usage: node detect.mjs [<repository folder>]");
    process.exitCode = 2;
  } else console.log(JSON.stringify(report(gather(root)), null, 2));
}
export {
  report,
  satisfies
};
