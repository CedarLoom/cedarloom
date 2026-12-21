import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { executable, hookFreeGit } from "../../core/git.mjs";
import { appGh, configFiles, configReads, gitEnv, hostVars, outputReads, tokenEnv, writeAppGh } from "./srt.mjs";
import { PROVIDER_ENV } from "../../core/policy.mjs";
const { dirname, join } = posix;
const SCRIPT = fileURLToPath(import.meta.url);
const DEVCONTAINER = fileURLToPath(new URL("devcontainer.mjs", import.meta.url));
const DEV_CONFIGS = [".devcontainer/devcontainer.json", ".devcontainer.json"];
const ENGINE_VARS = /* @__PURE__ */ new Set(["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "COMPOSE_PROJECT_NAME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_CERT_PATH", "DOCKER_TLS_VERIFY", "CONTAINER_HOST", "CONTAINER_CONNECTION", "CONTAINERS_CONF", "CONTAINERS_STORAGE_CONF", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"]);
const engineEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => ENGINE_VARS.has(k)));
const TOOLS_VOLUME = "cedarloom-tools";
const TOOLS_AT = "/cedarloom-tools";
const TOOLS_MOUNT = `${TOOLS_VOLUME}:${TOOLS_AT}:ro,nocopy`;
const INSTALLED = ".cedarloom-installed";
const TOOLS = {
  node: { version: "24.24.0", bin: "bin", url: (a) => `https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-${a}.tar.gz`, sha256: { x64: "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937", arm64: "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8" } },
  gh: { version: "2.107.0", bin: "bin", url: (a) => `https://github.com/cli/cli/releases/download/v2.107.0/gh_2.107.0_linux_${a === "x64" ? "amd64" : "arm64"}.tar.gz`, sha256: { x64: "3ff57ee1d323cf8ccb836f8fa4e59b9490aec0ebf596478e90f2ddd796bbb270", arm64: "2aa49071b5cc4665ae6f3af7d513f874fa9a648daf0aa4107f0630444ffbca1f" } },
  claude: { version: "2.1.345", bin: "", url: (a) => `https://registry.npmjs.org/@anthropic-ai/claude-code-linux-${a}/-/claude-code-linux-${a}-2.1.345.tgz`, sha256: { x64: "3859ab80e9ccf5ac51fd39ec36b61a540c664e06c6b0e518b4b0740c36f1ec49", arm64: "fe9128735b7bf48acf0871e7b1be3b34db93a8f9728940d9ee8fdb7de622fa04" } },
  antigravity: { version: "1.5.32", bin: "", flat: true, url: (a) => `https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.32-6473668667244544/${a === "x64" ? "linux-x64/cli_linux_x64" : "linux-arm/cli_linux_arm64"}.tar.gz`, sha512: { x64: "f6ad9a71eaedf44327e9923336b5997566d2c42a960871b7dc900b38fd6a8087b37f5d2a69d155ef885292c76de655cd70d0c4c29c9e0f5592bb7f6895125545", arm64: "b70c88fcc428517080a2b3978b517a85bcbded6ce90d72feb7b377ee3561536fcb58a18e4a250cc853ca2ee06a338a592541c940ae51c905bf6beec41232ee16" } },
  codex: { version: "0.178.0", bin: (a) => `vendor/${a === "x64" ? "x86_64" : "aarch64"}-unknown-linux-musl/bin`, url: (a) => `https://registry.npmjs.org/@openai/codex/-/codex-0.178.0-linux-${a}.tgz`, sha256: { x64: "8e5bdc15a331b143e1c35863af855f29c1d420d97d5548906aa412a0ba3058ef", arm64: "634b235ced4f217344ba3a3a3d6ed21decdf41c87e9a0f59477ae87c9335950d" } }
};
const toolDir = (tool, arch) => `${TOOLS_AT}/${tool}-${TOOLS[tool].version}-${arch}`;
const toolBin = (tool, arch) => {
  const bin = TOOLS[tool].bin;
  return join(toolDir(tool, arch), typeof bin === "string" ? bin : bin(arch)).replace(/\/$/, "");
};
const AGENTS = { claude: "claude", codex: "codex", agy: "antigravity" };
const CODEX_PLUGIN = "plugins/cache/cedarloom/cedarloom/local";
const CODEX_CONFIG = '[plugins."cedarloom@cedarloom"]\nenabled = true\n';
const AGY_PLUGIN = ".gemini/config/plugins/cedarloom";
const AGY_SETTINGS = JSON.stringify({ modelProvider: "gemini" });
const within = (path, root) => path === root || path.startsWith(`${root}/`);
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};
const must = (path) => {
  const found = real(path);
  if (!found) throw new Error(`${path} does not resolve`);
  return found;
};
function regular(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    return fstatSync(fd).isFile() ? readFileSync(fd, "utf8") : null;
  } finally {
    closeSync(fd);
  }
}
function defaultConfig(repo, dir) {
  const g = hookFreeGit(hookFreeGit(repo)("rev-parse", "--show-toplevel").trim());
  let head;
  try {
    head = g("rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD^{commit}").trim();
  } catch {
    throw new Error(`${repo} has no origin/HEAD, which names the default branch: run git remote set-head origin --auto there`);
  }
  const path = DEV_CONFIGS.find((p) => {
    try {
      g("cat-file", "-e", `${head}:${p}`);
      return true;
    } catch {
      return false;
    }
  });
  if (!path) throw new Error(`the default branch holds no dev container config (${DEV_CONFIGS.join(" or ")}), and a container sandbox starts from its shared image`);
  const root = join(dir, "config"), archive = join(dir, "config.tar");
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { mode: 448 });
  try {
    g("archive", "--format=tar", "-o", archive, head, path.includes("/") ? dirname(path) : path);
    execFileSync(executable("tar"), ["-xf", archive, "-C", root], { stdio: ["ignore", "ignore", "pipe"] });
  } finally {
    rmSync(archive, { force: true });
  }
  return { config: join(root, path), root };
}
const bind = (source, target, readonly) => {
  for (const path of [source, target]) if (path.includes(",")) throw new Error(`${path} holds a comma, which a mount cannot take`);
  return `type=bind,source=${source},target=${target}${readonly ? ",readonly" : ""}`;
};
const at = (path, readonly) => bind(must(path), path, readonly);
function prepare(dir, points) {
  let first = true;
  try {
    mkdirSync(join(dir, "home"), { mode: 448 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    first = false;
  }
  if (first) {
    for (const sub of ["home/.claude", "home/.codex", "home/.config", "home/.config/gh"]) mkdirSync(join(dir, sub), { mode: 448 });
    for (const { path, folder } of points) {
      mkdirSync(folder ? path : dirname(path), { recursive: true, mode: 448 });
      if (!folder) writeFileSync(path, "", { mode: 384, flag: "wx" });
    }
  }
  mkdirSync(join(dir, "tmp"), { recursive: true, mode: 448 });
  for (const sub of ["home", "tmp"]) if (!lstatSync(join(dir, sub)).isDirectory()) throw new Error(`${join(dir, sub)} is no folder: the worker replaced it`);
}
function provider(engine) {
  return {
    name: engine,
    engine,
    // The engine from PATH, as its real file, which no worker can change, and which answers; the dev container CLI, which starts the
    // container, and tar, which unpacks the tools, from PATH.
    check(writable) {
      if (process.platform !== "darwin" && process.platform !== "linux") return { refused: `${engine} runs workers on macOS and Linux only, and this machine runs ${process.platform}` };
      const found = executable(engine);
      const file = found ? real(found) : null;
      if (!file) return { refused: `${engine} is in no absolute folder of PATH: install it` };
      const shut = writable.find((folder) => within(file, folder) || within(folder, file));
      if (shut !== void 0) return { refused: `${engine}'s ${file} lies in ${shut}, which a worker can write` };
      for (const tool of ["devcontainer", "tar"]) if (!executable(tool)) return { refused: `${tool} is in no absolute folder of PATH, and a ${engine} sandbox needs it` };
      const ran = spawnSync(file, ["info"], { env: engineEnv(process.env), stdio: "ignore", timeout: 1e4, killSignal: "SIGKILL" });
      if (ran.status !== 0) return { refused: `${engine} info ${ran.error ? `failed (${ran.error.message})` : `exited with ${ran.status ?? ran.signal}`}: start the engine` };
      return { program: file };
    },
    // A Claude Code, Codex or Antigravity worker on its configured tokens, gh, identity and signing key, which it refuses without, and
    // with an engine that is no longer the real file check found. Claude Code loads each plugin from its install folder (--plugin-dir)
    // with the job's settings; Codex loads CedarLoom from its CODEX_HOME, whose plugin folder and config.toml are mounted; Antigravity
    // from its global plugin folder in HOME, with the Gemini API and no self-update; all read-only.
    wrap(command, job, tokens) {
      if (!job.git || !tokens?.agent.value || !Object.keys(tokens.providers).length || Object.values(tokens.providers).some((t) => !t)) throw new Error(`${engine}: a worker needs its agent's token, a token for each of its providers, gh and git identity`);
      if (!job.program || real(job.program) !== job.program) throw new Error(`${engine}: ${job.program ?? "no program"} is not the real engine file the start checked`);
      const agent = AGENTS[command.file.split("/").at(-1) ?? ""];
      if (!agent) throw new Error(`${engine}: runs Claude Code, Codex and Antigravity workers only`);
      const host = command.env["GH_HOST"] || "github.com";
      if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) throw new Error(`${engine}: GH_HOST is no host name`);
      const { dir, worktree } = job;
      must(worktree);
      const key = join(dir, "signing", "key");
      if (!lstatSync(key, { throwIfNoEntry: false })?.isFile()) throw new Error(`${engine}: the signing key ${key} is no file`);
      const home = join(dir, "home"), tmp = join(dir, "tmp"), codexHome = join(home, ".codex");
      const plugins = [must(job.plugin), ...job.plugins.map(must)];
      const points = agent === "codex" ? [{ path: join(codexHome, CODEX_PLUGIN), folder: true }, { path: join(codexHome, "config.toml"), folder: false }] : agent === "antigravity" ? [{ path: join(home, AGY_PLUGIN), folder: true }] : [];
      prepare(dir, points);
      if (agent === "codex") writeFileSync(join(dir, "codex.toml"), CODEX_CONFIG, { mode: 420 });
      const own = agent === "claude" ? { mounts: [join(dir, "settings.json"), ...plugins].map((p) => at(p, true)), env: { CLAUDE_CONFIG_DIR: join(home, ".claude"), DISABLE_AUTOUPDATER: "1" }, args: plugins.flatMap((d) => ["--plugin-dir", d]) } : agent === "codex" ? { mounts: [bind(plugins[0], join(codexHome, CODEX_PLUGIN), true), bind(must(join(dir, "codex.toml")), join(codexHome, "config.toml"), true)], env: { CODEX_HOME: codexHome }, args: [] } : { mounts: [bind(plugins[0], join(home, AGY_PLUGIN), true)], env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true" }, args: ["--settings", AGY_SETTINGS] };
      const app = appGh(dir, tokens);
      const mounts = [
        at(home, false),
        at(tmp, false),
        ...app ? [at(app, true)] : [],
        ...[key, join(worktree, ".cedarloom", "brief.md")].map((p) => at(p, true)),
        ...own.mounts,
        // The scripts the brief names by the watcher's plugin folder, at that path, where the worker's own plugin is not mounted there.
        ...agent === "claude" && plugins.includes(must(job.scripts)) ? [] : [at(must(job.scripts), true)],
        ...configFiles(job.configHome).map((f) => bind(f.real, f.at, true)),
        ...outputReads(job).map((o) => bind(o.real, o.at, true))
      ];
      const git = gitEnv("gh", host, key, job.git, home, "ssh-keygen");
      const secrets = tokenEnv(command.env, tokens);
      const env = {
        ...hostVars(command.env),
        HOME: home,
        TMPDIR: tmp,
        ...own.env,
        XDG_CONFIG_HOME: job.configHome,
        ...git,
        CEDARLOOM_SANDBOX: engine
      };
      const spec = { engine: job.program, dir, worktree, repo: job.repo, mounts, ...job.network ? { network: job.network } : {}, env, secrets: Object.keys(secrets), agent, args: [...own.args, ...command.args], ...app ? { app: PROVIDER_ENV["github"].token(command.env["GH_HOST"] || void 0) } : {} };
      return { file: process.execPath, args: [SCRIPT, "run", JSON.stringify(spec)], env: { ...engineEnv(command.env), ...secrets } };
    },
    reach: (_env, _programs, configHome) => configReads(configHome)
  };
}
const podman = provider("podman");
const docker = provider("docker");
const call = (spec, args, input) => execFileSync(spec.engine, args, { env: engineEnv(process.env), encoding: "utf8", input, stdio: [input === void 0 ? "ignore" : "pipe", "pipe", "pipe"], maxBuffer: 64 << 20 }).trim();
async function start(spec) {
  const { config, root } = defaultConfig(spec.repo, spec.dir);
  const former = call(spec, ["ps", "-a", "-q", "--filter", `label=devcontainer.local_folder=${spec.worktree}`]).split("\n").filter(Boolean);
  if (former.length) call(spec, ["rm", "-f", ...former]);
  const sandbox = join(spec.dir, "sandbox.json");
  writeFileSync(sandbox, JSON.stringify({ mounts: spec.mounts, volumes: [TOOLS_MOUNT], repo: spec.repo, root, ...spec.network ? { network: spec.network } : {} }), { mode: 384 });
  const up = spawnSync(process.execPath, [DEVCONTAINER, "up", "--workspace-folder", spec.worktree, "--config", config, "--docker-path", spec.engine, "--remove-existing-container", "--sandbox", sandbox], { cwd: spec.worktree, env: engineEnv(process.env), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 << 20 });
  if (up.status !== 0) throw new Error(`the container did not start: devcontainer.mjs up ${up.error ? up.error.message : `exited with ${up.status ?? up.signal}`}`);
  const out = JSON.parse(up.stdout.trim().split("\n").at(-1) ?? "");
  if (out.outcome !== "success" || !out.containerId || !out.remoteUser || out.remoteWorkspaceFolder !== spec.worktree) throw new Error(`the container did not start: devcontainer up printed ${up.stdout.trim().slice(-300)}`);
  const machine = call(spec, ["exec", out.containerId, "uname", "-m"]);
  const arch = machine === "x86_64" ? "x64" : machine === "aarch64" ? "arm64" : null;
  if (!arch) throw new Error(`the container runs on ${machine.slice(0, 40)}, and the pinned tools are for x86_64 and aarch64`);
  const missing = spawnSync(spec.engine, ["exec", out.containerId, "sh", "-c", 'for p in git ssh-keygen; do command -v "$p" >/dev/null || echo "$p"; done'], { env: engineEnv(process.env), encoding: "utf8" });
  if (missing.status !== 0 || missing.stdout.trim()) throw new Error(`the image lacks ${missing.stdout.trim().split("\n").join(", ") || "a shell"}, which a sandboxed worker commits and signs with: add git and openssh-client to it`);
  const image = call(spec, ["inspect", "--type", "container", "--format", "{{.Image}}", out.containerId]);
  for (const tool of ["node", "gh", spec.agent]) await install(spec, out.containerId, image, tool, arch);
  return { id: out.containerId, user: out.remoteUser, folder: out.remoteWorkspaceFolder, arch };
}
async function install(spec, id, image, tool, arch) {
  const folder = toolDir(tool, arch);
  if (spawnSync(spec.engine, ["exec", id, "test", "-f", `${folder}/${INSTALLED}`], { env: engineEnv(process.env), stdio: "ignore" }).status === 0) return;
  const url = TOOLS[tool].url(arch);
  const response = await fetch(url, { signal: AbortSignal.timeout(6e5) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const pin = TOOLS[tool];
  const [hash, want] = "sha512" in pin ? ["sha512", pin.sha512[arch]] : ["sha256", pin.sha256[arch]];
  const sum = createHash(hash).update(bytes).digest("hex");
  if (sum !== want) throw new Error(`${url} has ${hash.toUpperCase()} ${sum}, not the pinned ${want}`);
  const stage = join(spec.dir, `tools-${randomUUID()}`);
  mkdirSync(stage, { mode: 448 });
  const helper = call(spec, ["create", "--volume", `${TOOLS_VOLUME}:${TOOLS_AT}:nocopy`, image]);
  try {
    const unpacked = join(stage, folder.split("/").at(-1));
    mkdirSync(unpacked, { mode: 493 });
    execFileSync(executable("tar"), ["-xzf", "-", "-C", unpacked, ..."flat" in pin ? [] : ["--strip-components=1"]], { input: bytes, stdio: ["pipe", "ignore", "pipe"], maxBuffer: 64 << 20 });
    writeFileSync(join(stage, INSTALLED), `${url} ${want}
`, { mode: 420 });
    call(spec, ["cp", unpacked, `${helper}:${TOOLS_AT}/`]);
    call(spec, ["cp", join(stage, INSTALLED), `${helper}:${folder}/${INSTALLED}`]);
  } finally {
    spawnSync(spec.engine, ["rm", "-f", helper], { env: engineEnv(process.env), stdio: "ignore" });
    rmSync(stage, { recursive: true, force: true });
  }
}
async function run(spec) {
  const file = join(spec.dir, "container.json");
  let started;
  const kept = regular(file);
  if (kept === null) {
    started = await start(spec);
    writeFileSync(file, JSON.stringify(started), { mode: 384, flag: "wx" });
  } else started = JSON.parse(kept);
  if (spec.app) writeAppGh(spec.dir, join(toolBin("gh", started.arch), "gh"), spec.app);
  const path = [...spec.app ? [join(spec.dir, "app")] : [], toolBin(spec.agent, started.arch), toolBin("gh", started.arch), toolBin("node", started.arch)].join(":");
  const vars = [...Object.entries(spec.env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), ...spec.secrets.flatMap((k) => ["--env", k])];
  const r = spawnSync(spec.engine, ["exec", "--user", started.user, "--workdir", started.folder, ...vars, started.id, "/bin/sh", "-c", 'PATH="$0:$PATH" exec "$@"', path, spec.agent, ...spec.args], { env: { ...engineEnv(process.env), ...Object.fromEntries(spec.secrets.map((k) => [k, process.env[k]])) }, stdio: ["ignore", "inherit", "inherit"] });
  if (r.error) throw r.error;
  return r.status ?? 1;
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SCRIPT);
  } catch {
    return false;
  }
};
if (isMain()) {
  const [command, spec] = process.argv.slice(2);
  try {
    if (command !== "run" || spec === void 0) throw new Error("usage: container.mjs run <spec JSON>");
    process.exitCode = await run(JSON.parse(spec));
  } catch (e) {
    console.error(`container sandbox: ${String(e.message).trim().split("\n")[0]}`);
    process.exitCode = 2;
  }
}
export {
  DEV_CONFIGS,
  ENGINE_VARS,
  docker,
  engineEnv,
  podman
};
