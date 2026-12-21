import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { git, workerEnv } from "../session/plain.mjs";
import { BRIEF, RESULT } from "../session/worker-files.mjs";
import { IMAGE_PREFIX, packagesVolume } from "../session/containers.mjs";
import { requireProgram } from "../../core/lock.mjs";
const SCRIPT = fileURLToPath(import.meta.url);
const OVERRIDE = "cedarloom-devcontainer.json";
const PACKAGES_AT = "/cedarloom-packages";
const LOCKFILES = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"];
const BUILT = [
  "build",
  "dockerFile",
  "context",
  "image",
  "features",
  "overrideFeatureInstallOrder",
  "configFilePath",
  "init",
  "privileged",
  "capAdd",
  "securityOpt",
  "entrypoint",
  "mounts",
  "customizations",
  "onCreateCommand",
  "updateContentCommand",
  "postCreateCommand",
  "postStartCommand",
  "postAttachCommand",
  "waitFor",
  "remoteUser",
  "containerUser",
  "userEnvProbe",
  "remoteEnv",
  "containerEnv",
  "overrideCommand",
  "portsAttributes",
  "otherPortsAttributes",
  "forwardPorts",
  "shutdownAction",
  "updateRemoteUserUID",
  "hostRequirements"
];
const dockerPattern = (p) => {
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "*" && p[i + 1] === "*") {
      i += p[i + 2] === "/" ? 2 : 1;
      re += i + 1 < p.length ? "(.*/)?" : ".*";
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "[" && p.indexOf("]", i + 1) > i) {
      re += p.slice(i, p.indexOf("]", i + 1) + 1);
      i = p.indexOf("]", i + 1);
    } else re += (c === "\\" && i + 1 < p.length ? p[++i] : c).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
};
const clean = (p) => {
  const c = posix.normalize(p).replace(/\/+$/, "").replace(/^\/+/, "");
  return c === "." ? "" : c;
};
const matches = (re, path) => path.split("/").some((_, i, parts) => re.test(parts.slice(0, i + 1).join("/")));
function contextFiles(dockerfile, context) {
  let text;
  try {
    text = dockerfile === void 0 ? "COPY . /" : readFileSync(dockerfile, "utf8");
  } catch {
    return [];
  }
  const sources = [];
  for (const line of text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n").replace(/\\[ \t]*\r?\n/g, " ").split("\n")) {
    const m = /^\s*(COPY|ADD|RUN)\s+((?:--\S+\s+)*)(.*)$/i.exec(line);
    if (!m) continue;
    const flags = (m[2] ?? "").split(/\s+/).filter(Boolean);
    if (m[1]?.toUpperCase() === "RUN") {
      for (const mount of flags.filter((f) => f.startsWith("--mount="))) {
        const o = Object.fromEntries(mount.slice("--mount=".length).split(",").map((kv) => [kv.split("=")[0], kv.slice(kv.indexOf("=") + 1)]));
        if ((o["type"] ?? "bind") === "bind" && o["from"] === void 0) sources.push(o["source"] ?? o["src"] ?? ".");
      }
      continue;
    }
    if (flags.some((f) => f.startsWith("--from="))) continue;
    let args;
    try {
      args = m[3]?.trim().startsWith("[") ? JSON.parse(m[3]) : void 0;
    } catch {
    }
    sources.push(...(Array.isArray(args) ? args.map(String) : (m[3] ?? "").trim().split(/\s+/)).slice(0, -1));
  }
  let ignore = "";
  for (const file of [...dockerfile === void 0 ? [] : [`${dockerfile}.dockerignore`], join(context, ".dockerignore")]) {
    try {
      ignore = readFileSync(file, "utf8");
      break;
    } catch {
    }
  }
  const rules = ignore.split(/\r?\n/).filter((l) => !l.startsWith("#")).map((l) => l.trim()).filter(Boolean).map((l) => ({ except: l.startsWith("!"), re: dockerPattern(clean(l.replace(/^!\s*/, ""))) }));
  const ignored = (path) => rules.reduce((out, r) => matches(r.re, path) ? !r.except : out, false);
  const exceptions = rules.some((r) => r.except);
  const walk = (path) => {
    if (path.split("/").includes(".git")) return [];
    let entries;
    try {
      entries = readdirSync(join(context, path), { withFileTypes: true });
    } catch {
      return path && !ignored(path) ? [path] : [];
    }
    return entries.flatMap((e) => {
      const p = path ? `${path}/${e.name}` : e.name;
      if (e.isDirectory()) return exceptions || !ignored(p) ? walk(p) : [];
      return (e.isFile() || e.isSymbolicLink()) && e.name !== ".git" && !ignored(p) ? [p] : [];
    });
  };
  let all;
  return [...new Set(sources.filter((s) => !s.startsWith("<<") && !/^[a-z][a-z0-9+.-]*:\/\/|^git@/i.test(s)).flatMap((s) => {
    const path = s.includes("$") ? "" : clean(s);
    if (path === ".." || path.startsWith("../")) return [];
    if (!/[*?[\\]/.test(path)) return walk(path);
    const re = dockerPattern(path);
    return (all ??= walk("")).filter((f) => matches(re, f));
  }))].map((p) => join(context, p));
}
const composeFiles = (configFile, config, workspace) => {
  if (!config["dockerComposeFile"]) return [];
  const named = [config["dockerComposeFile"]].flat().map(String);
  if (named.length) return named.map((f) => resolve(dirname(configFile), f));
  let listed = process.env["COMPOSE_FILE"];
  if (!listed) try {
    listed = /^COMPOSE_FILE=(.+)$/m.exec(readFileSync(join(workspace, ".env"), "utf8"))?.[1]?.trim();
  } catch {
  }
  if (listed) return listed.split(delimiter).map((f) => resolve(workspace, f));
  const override = join(workspace, "docker-compose.override.yml");
  let file = false;
  try {
    file = statSync(override).isFile();
  } catch {
  }
  return [join(workspace, "docker-compose.yml"), ...file ? [override] : []];
};
const BUILD_FILES = ["Containerfile", "ContainerFile", "containerfile", "Dockerfile", "DockerFile", "dockerfile"];
const buildFile = (context) => {
  let names = [];
  try {
    names = readdirSync(context);
  } catch {
  }
  return BUILD_FILES.find((n) => names.includes(n)) ?? "Dockerfile";
};
const unquote = (v) => v.startsWith('"') ? JSON.parse(v) : v.startsWith("'") ? v.slice(1, -1).replace(/''/g, "'") : v;
function composeBuilds(text, workspace, read) {
  const { found, extended } = composeServices(text, workspace);
  const inherited = (service, seen) => {
    const own = found.get(service), from = extended.get(service);
    if (!from || seen.includes(service)) return own;
    const text2 = from.file === void 0 ? void 0 : read(from.file);
    const base = from.file === void 0 ? inherited(from.service, [...seen, service]) : text2 === void 0 ? void 0 : composeServices(text2, workspace).found.get(from.service);
    return !base || !own ? base ?? own : { context: own.context ?? base.context, dockerfile: own.dockerfile ?? base.dockerfile, inline: own.inline ?? base.inline, hasBuild: own.hasBuild ?? base.hasBuild, image: own.image ?? base.image, user: own.user ?? base.user, platform: own.platform ?? base.platform, settings: base.settings + own.settings, named: [...base.named, ...own.named] };
  };
  const folder = (value) => !/^[a-z][a-z0-9+.-]*:|^git@/i.test(value);
  const builds = /* @__PURE__ */ new Map();
  const services = /* @__PURE__ */ new Map();
  for (const service of /* @__PURE__ */ new Set([...found.keys(), ...extended.keys()])) {
    const b = inherited(service, []);
    if (!b) continue;
    services.set(service, { image: b.image === void 0 ? void 0 : unquote(b.image), user: b.user === void 0 ? void 0 : unquote(b.user), platform: b.platform === void 0 ? void 0 : unquote(b.platform), hasBuild: b.hasBuild });
    if (b.context === void 0) continue;
    const context = unquote(b.context);
    const contexts = Object.fromEntries(b.named.filter(([, v]) => folder(v)).map(([n, v]) => [n, resolve(workspace, v)]));
    builds.set(service, { context, dockerfile: b.inline ? void 0 : resolve(context, b.dockerfile === void 0 ? buildFile(context) : unquote(b.dockerfile)), settings: b.settings, contexts });
  }
  return { builds, services };
}
function composeServices(text, workspace) {
  const local = (line) => [.../* @__PURE__ */ new Set([realpathSync(workspace), workspace])].sort((a, b) => b.length - a.length).reduce((l, w) => l.split(w).join("."), line);
  const found = /* @__PURE__ */ new Map();
  const extended = /* @__PURE__ */ new Map();
  const path = [];
  let scalar;
  for (const line of text.split(/\r?\n/)) {
    const indent = line.search(/\S/);
    if (indent < 0 || line[indent] === "#") continue;
    const m = /^\s*([\w.-]+):(?:\s+(.*))?$/.exec(line);
    if (scalar && !m && indent > scalar.indent) {
      scalar.build[scalar.key] = `${scalar.build[scalar.key]} ${line.trim()}`;
      continue;
    }
    scalar = void 0;
    if (m) {
      while ((path.at(-1)?.indent ?? -1) >= indent) path.pop();
      path.push({ key: m[1], indent });
    }
    const [top, service, build, key] = path.map((p) => p.key);
    if (top === "services" && service !== void 0 && build === "extends" && m?.[2] !== void 0 && path.length <= 4) {
      const from = extended.get(service) ?? { service: "" };
      if (key === "file") from.file = unquote(m[2]);
      else from.service = unquote(m[2]);
      extended.set(service, from);
    }
    if (top === "services" && service !== void 0 && path.length === 3 && (build === "image" || build === "user" || build === "platform") && m?.[2] !== void 0) {
      const value = m[2].trim();
      if (value && value !== "null" && value !== "~") {
        const entry2 = found.get(service) ?? { settings: "", named: [] };
        found.set(service, entry2);
        entry2[build] = value;
        scalar = { build: entry2, key: build, indent };
      }
    }
    if (top !== "services" || build !== "build" || service === void 0) continue;
    const entry = found.get(service) ?? { settings: "", named: [] };
    found.set(service, entry);
    entry.hasBuild = true;
    if (!(path.length === 4 && key === "context")) entry.settings += `${local(line.trim())}
`;
    if (key === "additional_contexts") {
      const item = m ? void 0 : /^\s*-\s+(.*)$/.exec(line)?.[1];
      const pair = item !== void 0 ? unquote(item.trim()) : m && path.length === 5 ? `${m[1]}=${unquote(m[2] ?? "")}` : "";
      if (pair.includes("=")) entry.named.push([pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]);
    }
    if (!m) continue;
    if (path.length === 4 && key === "dockerfile_inline") entry.inline = true;
    if (path.length === 4 && (key === "context" || key === "dockerfile") && m[2] !== void 0) {
      entry[key] = m[2];
      scalar = { build: entry, key, indent };
    }
  }
  return { found, extended };
}
const serviceImage = (repository, service, key) => `${repository}/${service.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "service"}:${key}`;
const configBuilds = (configFile, config) => {
  const dir = dirname(configFile);
  const build = config["build"];
  const dockerfile = build?.dockerfile ?? config["dockerFile"];
  return dockerfile ? [{ dockerfile: resolve(dir, dockerfile), context: resolve(dir, build?.context ?? config["context"] ?? ".") }] : [];
};
function imageKey(configFile, config, workspace, builds = configBuilds(configFile, config)) {
  const dir = dirname(configFile);
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  };
  const own = [join(real(workspace), BRIEF), join(real(workspace), RESULT), join(real(dir), ".env")];
  const files = [.../* @__PURE__ */ new Set([
    ...realpathSync(dir) === realpathSync(workspace) ? [configFile] : readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== ".env").map((f) => join(f.parentPath, f.name)),
    ...composeFiles(configFile, config, workspace),
    ...builds.flatMap(({ dockerfile, context }) => {
      const realContext = real(context);
      return [...dockerfile === void 0 ? [] : [dockerfile], ...contextFiles(dockerfile, context).filter((f) => !own.includes(join(realContext, relative(context, f))))];
    }),
    ...builds.flatMap((b) => Object.values(b.contexts ?? {})).flatMap((folder) => {
      let entries;
      try {
        entries = readdirSync(folder, { recursive: true, withFileTypes: true });
      } catch {
        return [];
      }
      return entries.filter((e) => (e.isFile() || e.isSymbolicLink()) && !relative(folder, join(e.parentPath, e.name)).split(sep).includes(".git")).map((e) => join(e.parentPath, e.name)).filter((f) => !own.includes(join(real(folder), relative(folder, f))));
    })
  ])];
  const hash = createHash("sha256");
  for (const settings of builds.map((b) => b.settings).filter(Boolean)) hash.update(`${settings}\0`);
  for (const f of [...files, ...LOCKFILES.map((l) => join(workspace, l))].sort()) {
    let content;
    try {
      content = readFileSync(f);
    } catch {
      continue;
    }
    hash.update(`${relative(workspace, f)}\0`).update(content).update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}
function imageRepository(workspace) {
  const clone = dirname(realpathSync(git(workspace, "rev-parse", "--path-format=absolute", "--git-common-dir")));
  return `${IMAGE_PREFIX}${basename(clone).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "repo"}-${createHash("sha256").update(clone).digest("hex").slice(0, 8)}`;
}
const COMPOSE_BUILD_DROPPED = ["dockerComposeFile", "service", "runServices", "build", "dockerFile", "context", "configFilePath", "initializeCommand"];
function composeBuildConfig(config, baseImage, composeUser) {
  const out = {
    ...Object.fromEntries(Object.entries(config).filter(([k]) => !COMPOSE_BUILD_DROPPED.includes(k))),
    image: baseImage
  };
  if (out["containerUser"] === void 0 && composeUser !== void 0 && composeUser !== "") out["containerUser"] = composeUser;
  return out;
}
const NETWORK_ARGS = /^--(network|net)(=|$)/;
function containerConfig(config, from, packages, sandbox) {
  const runArgs = (Array.isArray(config["runArgs"]) ? config["runArgs"] : []).map(String);
  return {
    ...Object.fromEntries(Object.entries(config).filter(([k]) => !BUILT.includes(k) && k !== "initializeCommand")),
    ...from,
    containerEnv: { npm_config_cache: `${PACKAGES_AT}/npm`, npm_config_store_dir: `${PACKAGES_AT}/pnpm` },
    mounts: [{ type: "volume", source: packages, target: PACKAGES_AT, external: true }, ...sandbox?.mounts ?? []],
    ...sandbox ? {
      workspaceMount: `type=bind,source=${sandbox.source},target=${sandbox.workspace}`,
      workspaceFolder: sandbox.workspace,
      runArgs: [
        ...sandbox.network ? runArgs.filter((a, i) => !NETWORK_ARGS.test(a) && !/^--(network|net)$/.test(runArgs[i - 1] ?? "")) : runArgs,
        ...sandbox.volumes.flatMap((v) => ["-v", v]),
        ...sandbox.network ? [`--network=${sandbox.network}`] : []
      ]
    } : {}
  };
}
const option = (args, name) => {
  const i = args.findIndex((a) => a === name || a.startsWith(`${name}=`));
  return i < 0 ? void 0 : args[i] === name ? args[i + 1] : args[i]?.slice(name.length + 1);
};
const run = (file, args, cwd) => execFileSync(file, args, { cwd, encoding: "utf8", env: workerEnv(), stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 << 20, windowsHide: true });
const pass = (file, args, cwd) => {
  const r = spawnSync(file, args, { cwd, env: workerEnv(), stdio: "inherit", windowsHide: true });
  if (r.error) throw r.error;
  return r.status ?? 1;
};
const ok = (file, args) => spawnSync(file, args, { env: workerEnv(), stdio: "ignore", windowsHide: true }).status === 0;
async function initialize(command, workspace) {
  const shell = process.platform === "win32" ? [process.env["ComSpec"] ?? "cmd.exe", "/c"] : ["/bin/sh", "-c"];
  const commands = typeof command === "string" || Array.isArray(command) ? [command] : command && typeof command === "object" ? Object.values(command) : [];
  const argvs = commands.map((c) => typeof c === "string" ? c.trim() ? [...shell, c] : [] : Array.isArray(c) ? c.map(String) : []).filter((a) => a.length);
  const statuses = await Promise.all(argvs.map(([file = "", ...rest]) => new Promise((done) => {
    let child;
    try {
      child = spawn(isAbsolute(file) ? file : file.includes("/") ? resolve(workspace, file) : requireProgram(file), rest, { cwd: workspace, env: workerEnv(), stdio: "inherit", windowsHide: true });
    } catch {
      return done(1);
    }
    child.on("error", () => done(1)).on("close", (code) => done(code ?? 1));
  })));
  if (statuses.some((s) => s !== 0)) throw new Error("the initializeCommand in the devcontainer.json failed");
}
async function up(given) {
  if (given.some((a) => a === "--override-config" || a.startsWith("--override-config="))) throw new Error("--override-config is this script's: start the container with devcontainer up");
  const sandboxFile = option(given, "--sandbox");
  const args = given.filter((a, i) => !(a === "--sandbox" || a.startsWith("--sandbox=") || given[i - 1] === "--sandbox"));
  const sandbox = sandboxFile === void 0 ? void 0 : JSON.parse(readFileSync(sandboxFile, "utf8"));
  const workspace = resolve(option(args, "--workspace-folder") ?? ".");
  const docker = option(args, "--docker-path") ?? "docker";
  const engine = isAbsolute(docker) ? docker : requireProgram(docker);
  const devcontainer = requireProgram("devcontainer");
  const context = spawnSync(engine, ["context", "show"], { encoding: "utf8", env: workerEnv(), stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  const isDocker = context.status === 0 && Boolean(context.stdout.trim());
  if (isDocker) process.env["BUILDX_BUILDER"] = context.stdout.trim();
  const engineShared = ["--workspace-folder", workspace, ...["--docker-path", "--docker-compose-path"].flatMap((o) => {
    const v = option(args, o);
    return v === void 0 ? [] : [o, v];
  })];
  const configOpt = option(args, "--config");
  const shared = [...engineShared, ...configOpt === void 0 ? [] : ["--config", configOpt]];
  const { configuration } = JSON.parse(run(devcontainer, ["read-configuration", ...shared]));
  const configFile = configuration.configFilePath.fsPath;
  if (sandbox && configuration["initializeCommand"] !== void 0) throw new Error("the dev container config has an initializeCommand, which would run on this host, and a container sandbox runs nothing there");
  if (sandbox && configuration["dockerComposeFile"] !== void 0) throw new Error("the dev container config uses Compose, which a container sandbox does not run");
  await initialize(configuration["initializeCommand"], workspace);
  const repository = imageRepository(sandbox ? sandbox.repo : workspace);
  const gitDir = sandboxFile !== void 0 ? dirname(resolve(sandboxFile)) : git(workspace, "rev-parse", "--absolute-git-dir");
  const build = (image2) => ok(engine, ["image", "inspect", image2]) ? 0 : pass(devcontainer, ["build", ...shared, "--image-name", image2]);
  let image, from;
  if (!configuration["dockerComposeFile"]) {
    image = `${repository}:${imageKey(configFile, configuration, sandbox ? sandbox.root : workspace)}`;
    from = { image };
    const status = build(image);
    if (status) return status;
  } else {
    const files = composeFiles(configFile, configuration, workspace);
    const path = option(args, "--docker-compose-path") ?? "docker-compose";
    const [file, ...pre] = ok(engine, ["compose", "version", "--short"]) ? [engine, "compose"] : [isAbsolute(path) ? path : requireProgram(path)];
    const listed = [configuration["dockerComposeFile"]].flat().length > 0;
    let envFile = [];
    try {
      if (!listed && statSync(join(workspace, ".env")).isFile()) envFile = ["--env-file", join(workspace, ".env")];
    } catch {
    }
    const compose = [...pre, ...files.flatMap((f) => ["-f", f]), ...envFile];
    let projectEnv = envFile;
    const first = files[0];
    try {
      if (listed && first !== void 0 && statSync(join(dirname(resolve(workspace, first)), ".env")).isFile()) projectEnv = ["--env-file", join(dirname(resolve(workspace, first)), ".env")];
    } catch {
    }
    const read = (extendsFile) => {
      try {
        return run(file, [...pre, "-f", resolve(workspace, extendsFile), ...projectEnv, "config"], workspace);
      } catch {
        return void 0;
      }
    };
    const { builds, services: serviceMeta } = composeBuilds(run(file, [...compose, "config"], workspace), workspace, read);
    const key = imageKey(configFile, configuration, workspace, [...builds.values()]);
    const service = String(configuration["service"]);
    const images = new Map([...builds.keys(), service].map((s) => [s, serviceImage(repository, s, key)]));
    const named = [...images].filter(([, i], n, all2) => all2.findIndex(([, j]) => j === i) !== n).map(([s]) => s);
    if (named.length) throw new Error(`services ${named.join(", ")} share an image name with another service: rename one`);
    image = images.get(service);
    const baseTag = `${image.slice(0, image.lastIndexOf(":"))}/base-${randomUUID().slice(0, 8)}:${key}`;
    const composeBuild = (targets) => {
      const names = join(gitDir, "cedarloom-compose-build.json");
      writeFileSync(names, JSON.stringify({ services: Object.fromEntries(targets.map(([s, tag]) => [s, { image: tag }])) }));
      return pass(file, [...compose, "-f", names, "build", ...targets.map(([s]) => s)], workspace);
    };
    const needMain = !ok(engine, ["image", "inspect", image]);
    const missing = [
      ...needMain && builds.has(service) ? [[service, baseTag]] : [],
      ...[...builds.keys()].filter((s) => s !== service && !ok(engine, ["image", "inspect", images.get(s)])).map((s) => [s, images.get(s)])
    ];
    let builtBase = false;
    try {
      if (missing.length) {
        if (missing.some(([s]) => s === service)) builtBase = true;
        const status = composeBuild(missing);
        if (status) return status;
      }
      if (!ok(engine, ["image", "inspect", image])) {
        const base = builds.has(service) ? baseTag : serviceMeta.get(service)?.image;
        if (!base) throw new Error(`service ${service} has neither build nor image in Compose configuration`);
        if (builds.has(service) && !ok(engine, ["image", "inspect", baseTag])) {
          builtBase = true;
          const status = composeBuild([[service, baseTag]]);
          if (status) return status;
        }
        const buildConfig = join(dirname(configFile), `${basename(configFile).startsWith(".") ? "." : ""}cedarloom-build-${randomUUID().slice(0, 8)}.json`);
        const fd = openSync(buildConfig, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 384);
        try {
          try {
            writeFileSync(fd, JSON.stringify(composeBuildConfig(configuration, base, serviceMeta.get(service)?.user), null, 2));
          } finally {
            closeSync(fd);
          }
          const platform = serviceMeta.get(service)?.platform;
          if (!isDocker && !builds.has(service) && platform && !ok(engine, ["image", "inspect", base])) {
            const pulled = pass(engine, ["pull", "--platform", platform, base]);
            if (pulled) return pulled;
          }
          const status = pass(devcontainer, ["build", ...engineShared, "--config", buildConfig, "--image-name", image, ...isDocker && platform ? ["--platform", platform] : []]);
          if (status) return status;
        } finally {
          rmSync(buildConfig, { force: true });
        }
      }
    } finally {
      if (builtBase) spawnSync(engine, ["rmi", baseTag], { env: workerEnv(), stdio: "ignore", windowsHide: true });
    }
    const folder = join(gitDir, "cedarloom-compose");
    mkdirSync(folder, { recursive: true });
    const resetFile = join(folder, "compose.yml");
    const yaml = ["services:", ...[...builds.keys(), ...builds.has(service) ? [] : [service]].flatMap((s) => [
      `  ${JSON.stringify(s)}:`,
      ...builds.has(s) ? ["    build: !reset null"] : [],
      `    image: ${JSON.stringify(images.get(s))}`,
      "    pull_policy: never"
    ]), ""].join("\n");
    writeFileSync(resetFile, yaml);
    const probe = spawnSync(file, [...compose, "-f", resetFile, "config"], { cwd: workspace, encoding: "utf8", env: workerEnv(), stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20, windowsHide: true });
    const after = probe.status === 0 ? composeBuilds(probe.stdout, workspace, read) : void 0;
    const useReset = after !== void 0 && ![...builds.keys()].some((s) => after.builds.has(s) || after.services.get(s)?.hasBuild);
    let overrideCompose = resetFile;
    if (!useReset) {
      const services = builds.has(service) ? {} : { [service]: { image } };
      for (const [s, b] of builds) {
        const stage = `FROM ${images.get(s)} AS cedarloom
`;
        writeFileSync(join(folder, `${s}.Dockerfile`), stage);
        services[s] = { build: { context: folder, ...b.dockerfile === void 0 ? { dockerfile_inline: stage } : { dockerfile: join(folder, `${s}.Dockerfile`) }, target: "cedarloom", pull: false } };
      }
      overrideCompose = join(folder, "compose.json");
      writeFileSync(overrideCompose, JSON.stringify({ services }, null, 2));
    }
    const all = [...files, overrideCompose];
    if (listed) from = { dockerComposeFile: all };
    else {
      from = { dockerComposeFile: [] };
      process.env["COMPOSE_FILE"] = all.join(delimiter);
    }
  }
  const packages = packagesVolume(repository, Boolean(sandbox));
  run(engine, ["run", "--rm", "--user", "0", "--entrypoint", "chmod", "-v", `${packages}:${PACKAGES_AT}`, image, "1777", PACKAGES_AT]);
  const override = join(gitDir, OVERRIDE);
  writeFileSync(override, JSON.stringify(containerConfig(configuration, from, packages, sandbox && { ...sandbox, workspace, source: realpathSync(workspace) }), null, 2));
  return pass(devcontainer, ["up", ...args, "--override-config", override]);
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SCRIPT);
  } catch {
    return false;
  }
};
if (isMain()) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command !== "up") throw new Error("usage: devcontainer.mjs up <devcontainer up options>");
    process.exitCode = await up(rest);
  } catch (e) {
    console.error(String(e.message).trim().split("\n")[0]);
    process.exitCode = 2;
  }
}
export {
  LOCKFILES,
  OVERRIDE,
  SCRIPT,
  composeBuildConfig,
  containerConfig,
  contextFiles,
  imageKey,
  imageRepository
};
