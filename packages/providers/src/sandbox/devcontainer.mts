// A worker's `devcontainer up` with one image per repository and dev container config (docs/providers/session.md#shared-dev-container-image):
// `node devcontainer.mts up <devcontainer up options> [--sandbox <file>]`. The dev container CLI names its build after the workspace folder, so each
// worktree would build its own image; this builds the config once as cedarloom-<repo>-<hash>:<key>, a Compose config each service
// that builds as cedarloom-<repo>-<hash>/<service>:<key>, and starts the worktree's containers from them, with a package cache volume
// of that repository.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, workerEnv } from '../session/worker.mts';
import { BRIEF, RESULT } from '../session/worker-files.mts';
import { IMAGE_PREFIX, packagesVolume } from '../session/containers.mts';
import { requireProgram } from '@cedarloom/shared/lock';

// This script, for the briefs that name it.
export const SCRIPT = fileURLToPath(import.meta.url);
// The container's config up writes in the worktree's git folder, out of the container's reach.
export const OVERRIDE = 'cedarloom-devcontainer.json';
// Where each container mounts its repository's package cache volume: npm's cache and pnpm's store live under it.
const PACKAGES_AT = '/cedarloom-packages';
export const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
// What the shared image already holds, so the container's config drops it: what it was built from, and the properties `devcontainer
// build` records in its devcontainer.metadata label (https://containers.dev/implementors/spec/#merge-logic), which `up` merges again:
// kept here, each lifecycle command would run twice.
const BUILT = ['build', 'dockerFile', 'context', 'image', 'features', 'overrideFeatureInstallOrder', 'configFilePath',
  'init', 'privileged', 'capAdd', 'securityOpt', 'entrypoint', 'mounts', 'customizations', 'onCreateCommand', 'updateContentCommand',
  'postCreateCommand', 'postStartCommand', 'postAttachCommand', 'waitFor', 'remoteUser', 'containerUser', 'userEnvProbe', 'remoteEnv',
  'containerEnv', 'overrideCommand', 'portsAttributes', 'otherPortsAttributes', 'forwardPorts', 'shutdownAction', 'updateRemoteUserUID',
  'hostRequirements'];

// A Docker path pattern (.dockerignore, a COPY source) as a regular expression: * and ? within a segment, ** across segments,
// [...] a class, \ an escape (https://docs.docker.com/build/concepts/context/#dockerignore-files).
const dockerPattern = (p: string) => {
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i] as string;
    if (c === '*' && p[i + 1] === '*') { i += p[i + 2] === '/' ? 2 : 1; re += i + 1 < p.length ? '(.*/)?' : '.*'; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '[' && p.indexOf(']', i + 1) > i) { re += p.slice(i, p.indexOf(']', i + 1) + 1); i = p.indexOf(']', i + 1); }
    else re += (c === '\\' && i + 1 < p.length ? (p[++i] as string) : c).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
};
// A path as Docker cleans it, relative to the context: '' for the context itself.
const clean = (p: string) => { const c = posix.normalize(p).replace(/\/+$/, '').replace(/^\/+/, ''); return c === '.' ? '' : c; };
// Whether a pattern matches a path or one of its parent folders.
const matches = (re: RegExp, path: string) => path.split('/').some((_, i, parts) => re.test(parts.slice(0, i + 1).join('/')));

// The files a Dockerfile takes from its build context, as Docker sends it: the sources of each COPY and ADD but those --from another
// stage or image, and of each RUN --mount bind mount without from, a bind mount's default being the whole context. A folder stands
// for every file in it, a pattern for every match, a source that names an ARG for the whole context. The context's files leave out
// what the Dockerfile's own <Dockerfile>.dockerignore, else the context's .dockerignore, excludes, and every .git, which differs per
// worktree. Sources outside the context, URLs and heredocs take none. A Dockerfile that cannot be read takes none; an inline one
// (dockerfile undefined, Compose's dockerfile_inline) is not read and takes the whole context.
function contextFiles(dockerfile: string | undefined, context: string) {
  let text: string;
  try { text = dockerfile === undefined ? 'COPY . /' : readFileSync(dockerfile, 'utf8'); } catch { return []; }
  const sources: string[] = [];
  // Comment lines go first: a comment may sit between the lines of an instruction.
  for (const line of text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n').replace(/\\[ \t]*\r?\n/g, ' ').split('\n')) {
    const m = /^\s*(COPY|ADD|RUN)\s+((?:--\S+\s+)*)(.*)$/i.exec(line);
    if (!m) continue;
    const flags = (m[2] ?? '').split(/\s+/).filter(Boolean);
    if (m[1]?.toUpperCase() === 'RUN') {
      for (const mount of flags.filter((f) => f.startsWith('--mount='))) {
        const o = Object.fromEntries(mount.slice('--mount='.length).split(',').map((kv) => [kv.split('=')[0], kv.slice(kv.indexOf('=') + 1)]));
        if ((o['type'] ?? 'bind') === 'bind' && o['from'] === undefined) sources.push(o['source'] ?? o['src'] ?? '.');
      }
      continue;
    }
    if (flags.some((f) => f.startsWith('--from='))) continue;
    let args: unknown;
    try { args = m[3]?.trim().startsWith('[') ? JSON.parse(m[3]) : undefined; } catch { /* not JSON: the shell form */ }
    sources.push(...(Array.isArray(args) ? args.map(String) : (m[3] ?? '').trim().split(/\s+/)).slice(0, -1));
  }
  let ignore = '';
  for (const file of [...(dockerfile === undefined ? [] : [`${dockerfile}.dockerignore`]), join(context, '.dockerignore')]) {
    try { ignore = readFileSync(file, 'utf8'); break; } catch { /* none here */ }
  }
  // Docker's rules: a # line is a comment, a ! line an exception, and the last rule that matches a path or a parent folder decides.
  const rules = ignore.split(/\r?\n/).filter((l) => !l.startsWith('#')).map((l) => l.trim()).filter(Boolean)
    .map((l) => ({ except: l.startsWith('!'), re: dockerPattern(clean(l.replace(/^!\s*/, ''))) }));
  const ignored = (path: string) => rules.reduce((out, r) => (matches(r.re, path) ? !r.except : out), false);
  const exceptions = rules.some((r) => r.except);
  // The files at path in the context; a folder an exception cannot reach into again is not read.
  const walk = (path: string): string[] => {
    if (path.split('/').includes('.git')) return [];
    let entries;
    // readdirSync throws on a file, which then stands for itself.
    try { entries = readdirSync(join(context, path), { withFileTypes: true }); } catch { return path && !ignored(path) ? [path] : []; }
    return entries.flatMap((e) => {
      const p = path ? `${path}/${e.name}` : e.name;
      if (e.isDirectory()) return exceptions || !ignored(p) ? walk(p) : [];
      return (e.isFile() || e.isSymbolicLink()) && e.name !== '.git' && !ignored(p) ? [p] : [];
    });
  };
  let all: string[] | undefined;
  return [...new Set(sources.filter((s) => !s.startsWith('<<') && !/^[a-z][a-z0-9+.-]*:\/\/|^git@/i.test(s)).flatMap((s) => {
    const path = s.includes('$') ? '' : clean(s);
    if (path === '..' || path.startsWith('../')) return [];
    if (!/[*?[\\]/.test(path)) return walk(path);
    const re = dockerPattern(path);
    return (all ??= walk('')).filter((f) => matches(re, f));
  }))].map((p) => join(context, p));
}

// An image a config builds: its Dockerfile (undefined when inline) and its build context, absolute, and for a Compose service the
// lines of its build as compose config prints them, interpolated, but its context, with the workspace's path as ., which a file the
// key does not read may set (args, labels, target, an inline Dockerfile, named build contexts), and its named build contexts that are
// a folder, absolute, by name.
type Build = { dockerfile: string | undefined; context: string; settings?: string; contexts?: Record<string, string> };
// The Compose files of a config, as the dev container CLI finds them: those dockerComposeFile names, relative to the config's folder;
// for an empty list, the ones COMPOSE_FILE names, else the workspace .env's COMPOSE_FILE, relative to the workspace, else its
// docker-compose.yml and docker-compose.override.yml where that file is (getDockerComposeFilePaths in
// https://github.com/devcontainers/cli/blob/v0.90.0/src/spec-configuration/configuration.ts). None for a single-container config.
const composeFiles = (configFile: string, config: Record<string, unknown>, workspace: string) => {
  if (!config['dockerComposeFile']) return [];
  const named = [config['dockerComposeFile']].flat().map(String);
  if (named.length) return named.map((f) => resolve(dirname(configFile), f));
  let listed = process.env['COMPOSE_FILE'];
  if (!listed) try { listed = /^COMPOSE_FILE=(.+)$/m.exec(readFileSync(join(workspace, '.env'), 'utf8'))?.[1]?.trim(); } catch { /* no .env */ }
  if (listed) return listed.split(delimiter).map((f) => resolve(workspace, f));
  const override = join(workspace, 'docker-compose.override.yml');
  let file = false;
  try { file = statSync(override).isFile(); } catch { /* none */ }
  return [join(workspace, 'docker-compose.yml'), ...(file ? [override] : [])];
};

// The build file podman-compose takes for a service that names none: the first of these its context holds, else none, which it
// refuses (container_to_build_args in https://github.com/containers/podman-compose/blob/v1.5.0/podman_compose.py).
const BUILD_FILES = ['Containerfile', 'ContainerFile', 'containerfile', 'Dockerfile', 'DockerFile', 'dockerfile'];
const buildFile = (context: string) => { let names: string[] = []; try { names = readdirSync(context); } catch { /* no context: no file */ } return BUILD_FILES.find((n) => names.includes(n)) ?? 'Dockerfile'; };

const unquote = (v: string) => (v.startsWith('"') ? JSON.parse(v) as string : v.startsWith('\'') ? v.slice(1, -1).replace(/''/g, '\'') : v);

// The services that build, by name, and each service's image, user and whether it has any build key in the output of `compose config`
// run in workspace, with each build's Dockerfile, build context, settings and named build contexts (additional_contexts). Docker Compose
// and podman-compose print block YAML with each build's context absolute and its Dockerfile relative to it; podman-compose prints no
// Dockerfile a service does not name (buildFile), and a named context as written, a list of name=value, which podman build takes from
// its working folder, the workspace as the dev container CLI runs Compose; Docker Compose a map of absolute paths. A named context with
// a scheme (docker-image://, service:, a URL) is no folder. A long value may go on over more lines, each further in. podman-compose
// prints the files before it resolves extends, so a service that extends another takes that one's build, image and user under its own
// keys: from this output, or from the output of the file it names, which read gives for its path from the workspace, as podman-compose
// opens it, one level deep (resolve_extends in https://github.com/containers/podman-compose/blob/v1.6.0/podman_compose.py).
type ServiceMeta = { image?: string | undefined; user?: string | undefined; platform?: string | undefined; hasBuild?: boolean | undefined };
function composeBuilds(text: string, workspace: string, read: (file: string) => string | undefined) {
  const { found, extended } = composeServices(text, workspace);
  const inherited = (service: string, seen: string[]): Raw | undefined => {
    const own = found.get(service), from = extended.get(service);
    if (!from || seen.includes(service)) return own;
    const text = from.file === undefined ? undefined : read(from.file);
    const base = from.file === undefined ? inherited(from.service, [...seen, service]) : text === undefined ? undefined : composeServices(text, workspace).found.get(from.service);
    return !base || !own ? base ?? own : { context: own.context ?? base.context, dockerfile: own.dockerfile ?? base.dockerfile, inline: own.inline ?? base.inline, hasBuild: own.hasBuild ?? base.hasBuild, image: own.image ?? base.image, user: own.user ?? base.user, platform: own.platform ?? base.platform, settings: base.settings + own.settings, named: [...base.named, ...own.named] };
  };
  const folder = (value: string) => !/^[a-z][a-z0-9+.-]*:|^git@/i.test(value);
  const builds = new Map<string, Build>();
  const services = new Map<string, ServiceMeta>();
  for (const service of new Set([...found.keys(), ...extended.keys()])) {
    const b = inherited(service, []);
    if (!b) continue;
    services.set(service, { image: b.image === undefined ? undefined : unquote(b.image), user: b.user === undefined ? undefined : unquote(b.user), platform: b.platform === undefined ? undefined : unquote(b.platform), hasBuild: b.hasBuild });
    if (b.context === undefined) continue;
    const context = unquote(b.context);
    const contexts = Object.fromEntries(b.named.filter(([, v]) => folder(v)).map(([n, v]) => [n, resolve(workspace, v)]));
    builds.set(service, { context, dockerfile: b.inline ? undefined : resolve(context, b.dockerfile === undefined ? buildFile(context) : unquote(b.dockerfile)), settings: b.settings, contexts });
  }
  return { builds, services };
}

// A service's build, image, user and platform as composeServices reads them, raw, and the service it extends, with the file that holds it unless its own.
type Raw = { context?: string | undefined; dockerfile?: string | undefined; inline?: boolean | undefined; hasBuild?: boolean | undefined; image?: string | undefined; user?: string | undefined; platform?: string | undefined; settings: string; named: [string, string][] };
function composeServices(text: string, workspace: string) {
  const local = (line: string) => [...new Set([realpathSync(workspace), workspace])].sort((a, b) => b.length - a.length).reduce((l, w) => l.split(w).join('.'), line);
  const found = new Map<string, Raw>();
  const extended = new Map<string, { file?: string; service: string }>();
  const path: { key: string; indent: number }[] = [];
  let scalar: { build: Raw; key: 'context' | 'dockerfile' | 'image' | 'user' | 'platform'; indent: number } | undefined;
  for (const line of text.split(/\r?\n/)) {
    const indent = line.search(/\S/);
    if (indent < 0 || line[indent] === '#') continue;
    const m = /^\s*([\w.-]+):(?:\s+(.*))?$/.exec(line);
    if (scalar && !m && indent > scalar.indent) { scalar.build[scalar.key] = `${scalar.build[scalar.key]} ${line.trim()}`; continue; }
    scalar = undefined;
    if (m) {
      while ((path.at(-1)?.indent ?? -1) >= indent) path.pop();
      path.push({ key: m[1] as string, indent });
    }
    const [top, service, build, key] = path.map((p) => p.key);
    if (top === 'services' && service !== undefined && build === 'extends' && m?.[2] !== undefined && path.length <= 4) {
      const from = extended.get(service) ?? { service: '' };
      if (key === 'file') from.file = unquote(m[2]);
      else from.service = unquote(m[2]);
      extended.set(service, from);
    }
    if (top === 'services' && service !== undefined && path.length === 3 && (build === 'image' || build === 'user' || build === 'platform') && m?.[2] !== undefined) {
      const value = m[2].trim();
      if (value && value !== 'null' && value !== '~') {
        const entry = found.get(service) ?? { settings: '', named: [] };
        found.set(service, entry);
        entry[build] = value;
        scalar = { build: entry, key: build, indent };
      }
    }
    if (top !== 'services' || build !== 'build' || service === undefined) continue;
    const entry = found.get(service) ?? { settings: '', named: [] };
    found.set(service, entry);
    entry.hasBuild = true;
    // A list item of args stays at their level, so it goes by the path of the key above it.
    // The context's files stand for it; the other lines go in as they are, a worktree's path aside, so worktrees of one build share it.
    if (!(path.length === 4 && key === 'context')) entry.settings += `${local(line.trim())}\n`;
    if (key === 'additional_contexts') {
      const item = m ? undefined : /^\s*-\s+(.*)$/.exec(line)?.[1];
      const pair = item !== undefined ? unquote(item.trim()) : m && path.length === 5 ? `${m[1]}=${unquote(m[2] ?? '')}` : '';
      if (pair.includes('=')) entry.named.push([pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]);
    }
    if (!m) continue;
    if (path.length === 4 && key === 'dockerfile_inline') entry.inline = true;
    if (path.length === 4 && (key === 'context' || key === 'dockerfile') && m[2] !== undefined) {
      entry[key] = m[2];
      scalar = { build: entry, key, indent };
    }
  }
  return { found, extended };
}

// The shared image of a Compose service: in the clone's image repository, by the service's name in the characters an image name allows.
const serviceImage = (repository: string, service: string, key: string) => `${repository}/${service.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'service'}:${key}`;
// The build of a single-container config, whose paths are relative to its folder: none for an image config.
const configBuilds = (configFile: string, config: Record<string, unknown>): Build[] => {
  const dir = dirname(configFile);
  const build = config['build'] as { dockerfile?: string; context?: string } | undefined;
  const dockerfile = build?.dockerfile ?? (config['dockerFile'] as string | undefined);
  return dockerfile ? [{ dockerfile: resolve(dir, dockerfile), context: resolve(dir, build?.context ?? (config['context'] as string | undefined) ?? '.') }] : [];
};

// The image key: the config's files by their path and content, the files each build's Dockerfile takes from its build context
// (contextFiles), every file of each named build context that is a folder, but those each worktree has its own
// of (each .git, the brief, the result file and the config folder's .env), and the lockfiles in
// the workspace root. The config's files: every file of its folder but .env, which initializeCommand may write per worktree, or for a
// config in the workspace root the config alone, the Compose files it names and each build's Dockerfile, wherever they are. A file
// that cannot be read counts as missing.
export function imageKey(configFile: string, config: Record<string, unknown>, workspace: string, builds = configBuilds(configFile, config)) {
  const dir = dirname(configFile);
  // Compared by real path: the workspace and the config's folder may name one folder through a link.
  const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
  const own = [join(real(workspace), BRIEF), join(real(workspace), RESULT), join(real(dir), '.env')];
  const files = [...new Set([
    ...(realpathSync(dir) === realpathSync(workspace) ? [configFile] : readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== '.env').map((f) => join(f.parentPath, f.name))),
    ...composeFiles(configFile, config, workspace),
    ...builds.flatMap(({ dockerfile, context }) => {
      const realContext = real(context);
      return [...(dockerfile === undefined ? [] : [dockerfile]), ...contextFiles(dockerfile, context).filter((f) => !own.includes(join(realContext, relative(context, f))))];
    }),
    ...builds.flatMap((b) => Object.values(b.contexts ?? {})).flatMap((folder) => {
      let entries;
      try { entries = readdirSync(folder, { recursive: true, withFileTypes: true }); } catch { return []; }
      return entries.filter((e) => (e.isFile() || e.isSymbolicLink()) && !relative(folder, join(e.parentPath, e.name)).split(sep).includes('.git'))
        .map((e) => join(e.parentPath, e.name)).filter((f) => !own.includes(join(real(folder), relative(folder, f))));
    }),
  ])];
  const hash = createHash('sha256');
  for (const settings of builds.map((b) => b.settings).filter(Boolean)) hash.update(`${settings}\0`);
  for (const f of [...files, ...LOCKFILES.map((l) => join(workspace, l))].sort()) {
    let content: Buffer;
    try { content = readFileSync(f); } catch { continue; }
    hash.update(`${relative(workspace, f)}\0`).update(content).update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

// The shared image's repository of a workspace, the clone or any worktree of it, so a worker and the watcher's cleanup name it alike:
// the clone's folder name in the characters an image name allows, and a hash of the clone's real path, so two clones of one name (a
// fork) differ. The clone is the folder of the workspace's common git folder.
export function imageRepository(workspace: string) {
  const clone = dirname(realpathSync(git(workspace, 'rev-parse', '--path-format=absolute', '--git-common-dir')));
  return `${IMAGE_PREFIX}${basename(clone).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'repo'}-${createHash('sha256').update(clone).digest('hex').slice(0, 8)}`;
}

// Keys dropped when building a Compose main service's features and metadata as a single-container image config.
const COMPOSE_BUILD_DROPPED = ['dockerComposeFile', 'service', 'runServices', 'build', 'dockerFile', 'context', 'configFilePath', 'initializeCommand'];

// Single-container build config for a Compose main service: installs features and records devcontainer.metadata on top of baseImage
// through `devcontainer build` without Compose or Bake. Written beside configFile so local features, their dependencies, and any
// devcontainer lockfile resolve in place without path rewriting or copying.
export function composeBuildConfig(config: Record<string, unknown>, baseImage: string, composeUser?: string) {
  const out: Record<string, unknown> = {
    ...Object.fromEntries(Object.entries(config).filter(([k]) => !COMPOSE_BUILD_DROPPED.includes(k))),
    image: baseImage,
  };
  if (out['containerUser'] === undefined && composeUser !== undefined && composeUser !== '') out['containerUser'] = composeUser;
  return out;
}

// A container sandbox's container (container.mts), from the file --sandbox names: the engine mounts, as its --mount takes them, the
// volumes, as its -v takes them, the engine network it joins instead of its own, the OCI runtime it runs under instead of the engine's default, the clone the job came from, whose image the
// container shares, and the top folder its config was exported into, which stands for the repository's top in the image key.
type Sandbox = { mounts: string[]; volumes: string[]; network?: string; runtime?: string; repo: string; root: string };
// The engine options that pick a container's network, or its runtime and that runtime's flags, which a sandbox's own replace.
const NETWORK_ARGS = ['--network', '--net'];
const RUNTIME_ARGS = ['--runtime', '--runtime-flag'];
// args without the options names, given as --name value or --name=value.
const without = (args: string[], names: string[]) => args.filter((a, i) => !names.includes(a.split('=')[0] as string) && !names.includes(args[i - 1] ?? ''));

// The config the container starts from: the workspace's, read and substituted by the dev container CLI, without what the image holds
// and the initializeCommand, which up ran, with from (the image, or the Compose files that start each service that builds from its
// shared image), the package cache volume and the variables that point npm and pnpm at it, which `up` merges with the image's. The
// volume is external: a Compose project would prefix its name with the project's, one volume per worktree; the dev container CLI
// ignores the key for a single container. A sandbox's container adds its mounts and volumes, joins its network, runs under its runtime, and mounts the
// workspace's real folder at the path the worker's job files name it by.
export function containerConfig(config: Record<string, unknown>, from: Record<string, unknown>, packages: string, sandbox?: Sandbox & { workspace: string; source: string }) {
  const runArgs = (Array.isArray(config['runArgs']) ? config['runArgs'] as unknown[] : []).map(String);
  return {
    ...Object.fromEntries(Object.entries(config).filter(([k]) => !BUILT.includes(k) && k !== 'initializeCommand')),
    ...from,
    containerEnv: { npm_config_cache: `${PACKAGES_AT}/npm`, npm_config_store_dir: `${PACKAGES_AT}/pnpm` },
    mounts: [{ type: 'volume', source: packages, target: PACKAGES_AT, external: true }, ...(sandbox?.mounts ?? [])],
    ...(sandbox ? {
      workspaceMount: `type=bind,source=${sandbox.source},target=${sandbox.workspace}`,
      workspaceFolder: sandbox.workspace,
      runArgs: [
        ...without(runArgs, [...(sandbox.network ? NETWORK_ARGS : []), ...(sandbox.runtime ? RUNTIME_ARGS : [])]),
        ...sandbox.volumes.flatMap((v) => ['-v', v]),
        ...(sandbox.network ? [`--network=${sandbox.network}`] : []),
        ...(sandbox.runtime ? [`--runtime=${sandbox.runtime}`] : []),
      ],
    } : {}),
  };
}

// The value of option name, as `--name value` or `--name=value`, or undefined.
const option = (args: string[], name: string) => {
  const i = args.findIndex((a) => a === name || a.startsWith(`${name}=`));
  return i < 0 ? undefined : args[i] === name ? args[i + 1] : args[i]?.slice(name.length + 1);
};
// cwd: the workspace for a Compose command, as the dev container CLI runs Compose there.
const run = (file: string, args: string[], cwd?: string) => execFileSync(file, args, { cwd, encoding: 'utf8', env: workerEnv(), stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 << 20, windowsHide: true });
// A command whose output is the user's: its status is this script's.
const pass = (file: string, args: string[], cwd?: string) => { const r = spawnSync(file, args, { cwd, env: workerEnv(), stdio: 'inherit', windowsHide: true }); if (r.error) throw r.error; return r.status ?? 1; };
const ok = (file: string, args: string[]) => spawnSync(file, args, { env: workerEnv(), stdio: 'ignore', windowsHide: true }).status === 0;

// The config's initializeCommand on the host, in the workspace, as the dev container CLI runs it: a string through the shell, an array
// as a program and its arguments, the commands of an object at once. One that fails or cannot start fails startup.
async function initialize(command: unknown, workspace: string) {
  const shell = process.platform === 'win32' ? [process.env['ComSpec'] ?? 'cmd.exe', '/c'] : ['/bin/sh', '-c'];
  const commands = typeof command === 'string' || Array.isArray(command) ? [command] : command && typeof command === 'object' ? Object.values(command) : [];
  const argvs = commands.map((c) => (typeof c === 'string' ? (c.trim() ? [...shell, c] : []) : Array.isArray(c) ? c.map(String) : [])).filter((a) => a.length);
  const statuses = await Promise.all(argvs.map(([file = '', ...rest]) => new Promise<number>((done) => {
    let child;
    try { child = spawn(isAbsolute(file) ? file : file.includes('/') ? resolve(workspace, file) : requireProgram(file), rest, { cwd: workspace, env: workerEnv(), stdio: 'inherit', windowsHide: true }); } catch { return done(1); }
    child.on('error', () => done(1)).on('close', (code) => done(code ?? 1));
  })));
  if (statuses.some((s) => s !== 0)) throw new Error('the initializeCommand in the devcontainer.json failed');
}

async function up(given: string[]) {
  if (given.some((a) => a === '--override-config' || a.startsWith('--override-config='))) throw new Error('--override-config is this script\'s: start the container with devcontainer up');
  // --sandbox is this script's own: devcontainer up never sees it.
  const sandboxFile = option(given, '--sandbox');
  const args = given.filter((a, i) => !(a === '--sandbox' || a.startsWith('--sandbox=') || given[i - 1] === '--sandbox'));
  const sandbox = sandboxFile === undefined ? undefined : JSON.parse(readFileSync(sandboxFile, 'utf8')) as Sandbox;
  const workspace = resolve(option(args, '--workspace-folder') ?? '.');
  const docker = option(args, '--docker-path') ?? 'docker';
  const engine = isAbsolute(docker) ? docker : requireProgram(docker);
  const devcontainer = requireProgram('devcontainer');
  // Every Docker build of this script and its children runs on the docker driver builder of the engine's current context, which
  // buildx names after the context: a Compose stage builds FROM a shared image in the engine's image store, which a builder of another
  // driver the user selected (docker-container) cannot read (https://docs.docker.com/build/builders/). Podman has no context show.
  const context = spawnSync(engine, ['context', 'show'], { encoding: 'utf8', env: workerEnv(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const isDocker = context.status === 0 && Boolean(context.stdout.trim());
  if (isDocker) process.env['BUILDX_BUILDER'] = context.stdout.trim();
  const engineShared = ['--workspace-folder', workspace, ...(['--docker-path', '--docker-compose-path'] as const).flatMap((o) => { const v = option(args, o); return v === undefined ? [] : [o, v]; })];
  const configOpt = option(args, '--config');
  const shared = [...engineShared, ...(configOpt === undefined ? [] : ['--config', configOpt])];
  const { configuration } = JSON.parse(run(devcontainer, ['read-configuration', ...shared])) as { configuration: Record<string, unknown> & { configFilePath: { fsPath: string } } };
  const configFile = configuration.configFilePath.fsPath;
  // A sandbox's container runs nothing on this host and reads no Compose file, which may lie outside its pinned config.
  if (sandbox && configuration['initializeCommand'] !== undefined) throw new Error('the dev container config has an initializeCommand, which would run on this host, and a container sandbox runs nothing there');
  if (sandbox && configuration['dockerComposeFile'] !== undefined) throw new Error('the dev container config uses Compose, which a container sandbox does not run');
  // Before the key and the builds read what it may write (a .env Compose reads, a file a Dockerfile copies), as devcontainer up runs it
  // before its build; the container's config leaves it out, so it runs once.
  await initialize(configuration['initializeCommand'], workspace);
  // A sandbox's image is its clone's, and its files go in its job folder beside the --sandbox file: its worker writes the worktree's git
  // folder, and this script would follow a link there.
  const repository = imageRepository(sandbox ? sandbox.repo : workspace);
  // In the worktree's own git folder: beside no other worktree's, and outside the work tree.
  const gitDir = sandboxFile !== undefined ? dirname(resolve(sandboxFile)) : git(workspace, 'rev-parse', '--absolute-git-dir');
  // The image the container starts from, built with the config's features when the engine lacks it: 0 once it is there.
  const build = (image: string) => (ok(engine, ['image', 'inspect', image]) ? 0 : pass(devcontainer, ['build', ...shared, '--image-name', image]));
  let image: string, from: Record<string, unknown>;
  if (!configuration['dockerComposeFile']) {
    image = `${repository}:${imageKey(configFile, configuration, sandbox ? sandbox.root : workspace)}`;
    from = { image };
    const status = build(image);
    if (status) return status;
  } else {
    const files = composeFiles(configFile, configuration, workspace);
    // The dev container CLI's Compose: the engine's compose command where it has one, else --docker-compose-path or docker-compose.
    const path = option(args, '--docker-compose-path') ?? 'docker-compose';
    const [file, ...pre] = (ok(engine, ['compose', 'version', '--short']) ? [engine, 'compose'] : [isAbsolute(path) ? path : requireProgram(path)]) as [string, ...string[]];
    // For an empty dockerComposeFile list the dev container CLI passes the workspace .env, where it is a file, to each Compose call
    // (envFile in https://github.com/devcontainers/cli/blob/v0.90.0/src/spec-node/dockerCompose.ts): Compose alone would read the .env
    // of the first file's folder, another for a COMPOSE_FILE in a subfolder.
    const listed = [configuration['dockerComposeFile']].flat().length > 0;
    let envFile: string[] = [];
    try { if (!listed && statSync(join(workspace, '.env')).isFile()) envFile = ['--env-file', join(workspace, '.env')]; } catch { /* no .env */ }
    const compose = [...pre, ...files.flatMap((f) => ['-f', f]), ...envFile];
    // A file another service extends, read alone with the main project's .env: the workspace one above, else the one beside the first
    // listed file, which Compose reads for the main project; read alone it would take the .env of the extended file's folder. One
    // Compose refuses alone gives no build, so that service builds per worktree.
    let projectEnv = envFile;
    const first = files[0];
    try { if (listed && first !== undefined && statSync(join(dirname(resolve(workspace, first)), '.env')).isFile()) projectEnv = ['--env-file', join(dirname(resolve(workspace, first)), '.env')]; } catch { /* no .env */ }
    const read = (extendsFile: string) => { try { return run(file, [...pre, '-f', resolve(workspace, extendsFile), ...projectEnv, 'config'], workspace); } catch { return undefined; } };
    const { builds, services: serviceMeta } = composeBuilds(run(file, [...compose, 'config'], workspace), workspace, read);
    const key = imageKey(configFile, configuration, workspace, [...builds.values()]);
    const service = String(configuration['service']);
    const images = new Map([...builds.keys(), service].map((s) => [s, serviceImage(repository, s, key)]));
    const named = [...images].filter(([, i], n, all) => all.findIndex(([, j]) => j === i) !== n).map(([s]) => s);
    if (named.length) throw new Error(`services ${named.join(', ')} share an image name with another service: rename one`);
    image = images.get(service) as string;
    // The main service's Compose base image shares repository and key with its sibling images so concurrent cleanup never treats it as a
    // competing key, uses a per-run /base-<id> path so concurrent workers do not untag each other's base and it cannot collide with a
    // service image, and is untagged once features finish or fail.
    const baseTag = `${image.slice(0, image.lastIndexOf(':'))}/base-${randomUUID().slice(0, 8)}:${key}`;
    const composeBuild = (targets: [string, string][]) => {
      const names = join(gitDir, 'cedarloom-compose-build.json');
      writeFileSync(names, JSON.stringify({ services: Object.fromEntries(targets.map(([s, tag]) => [s, { image: tag }])) }));
      return pass(file, [...compose, '-f', names, 'build', ...targets.map(([s]) => s)], workspace);
    };
    // Build every missing Compose service through `compose build` (keeping every Buildx Bake file-access check on), then build the main
    // service's features and devcontainer.metadata through single-container `devcontainer build` so Compose never hands Bake an
    // out-of-context Dockerfile-with-features.
    const needMain = !ok(engine, ['image', 'inspect', image]);
    const missing: [string, string][] = [
      ...(needMain && builds.has(service) ? [[service, baseTag] as [string, string]] : []),
      ...[...builds.keys()].filter((s) => s !== service && !ok(engine, ['image', 'inspect', images.get(s) as string])).map((s) => [s, images.get(s) as string] as [string, string]),
    ];
    let builtBase = false;
    try {
      if (missing.length) {
        if (missing.some(([s]) => s === service)) builtBase = true;
        const status = composeBuild(missing);
        if (status) return status;
      }
      if (!ok(engine, ['image', 'inspect', image])) {
        const base = builds.has(service) ? baseTag : serviceMeta.get(service)?.image;
        if (!base) throw new Error(`service ${service} has neither build nor image in Compose configuration`);
        // Sibling builds can take minutes, in which a cleanup may evict the main image or its base before features run.
        if (builds.has(service) && !ok(engine, ['image', 'inspect', baseTag])) {
          builtBase = true;
          const status = composeBuild([[service, baseTag]]);
          if (status) return status;
        }
        // Ephemeral build config beside configFile (matching its leading dot so devcontainer-lock.json or .devcontainer-lock.json resolves
        // in place, along with local features and their dependsOn/installsAfter dependencies). Created exclusively without following links.
        const buildConfig = join(dirname(configFile), `${basename(configFile).startsWith('.') ? '.' : ''}cedarloom-build-${randomUUID().slice(0, 8)}.json`);
        const fd = openSync(buildConfig, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
        try {
          try { writeFileSync(fd, JSON.stringify(composeBuildConfig(configuration, base, serviceMeta.get(service)?.user), null, 2)); } finally { closeSync(fd); }
          const platform = serviceMeta.get(service)?.platform;
          if (!isDocker && !builds.has(service) && platform && !ok(engine, ['image', 'inspect', base])) {
            const pulled = pass(engine, ['pull', '--platform', platform, base]);
            if (pulled) return pulled;
          }
          const status = pass(devcontainer, ['build', ...engineShared, '--config', buildConfig, '--image-name', image, ...(isDocker && platform ? ['--platform', platform] : [])]);
          if (status) return status;
        } finally {
          rmSync(buildConfig, { force: true });
        }
      }
    } finally {
      if (builtBase) spawnSync(engine, ['rmi', baseTag], { env: workerEnv(), stdio: 'ignore', windowsHide: true });
    }
    // Drop each service's build with `!reset null` and point it at its shared image with `pull_policy: never` where Compose supports it
    // (Docker Compose >= v2.24, avoiding a `devcontainer up` build that hands Bake a temp Dockerfile-with-features). Where Compose does
    // not support `!reset` (podman-compose), replace each build with a single-stage `FROM <shared> AS cedarloom` build instead.
    const folder = join(gitDir, 'cedarloom-compose');
    mkdirSync(folder, { recursive: true });
    const resetFile = join(folder, 'compose.yml');
    const yaml = ['services:', ...[...builds.keys(), ...(builds.has(service) ? [] : [service])].flatMap((s) => [
      `  ${JSON.stringify(s)}:`,
      ...(builds.has(s) ? ['    build: !reset null'] : []),
      `    image: ${JSON.stringify(images.get(s))}`,
      '    pull_policy: never',
    ]), ''].join('\n');
    writeFileSync(resetFile, yaml);
    const probe = spawnSync(file, [...compose, '-f', resetFile, 'config'], { cwd: workspace, encoding: 'utf8', env: workerEnv(), stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, windowsHide: true });
    const after = probe.status === 0 ? composeBuilds(probe.stdout, workspace, read) : undefined;
    const useReset = after !== undefined && ![...builds.keys()].some((s) => after.builds.has(s) || after.services.get(s)?.hasBuild);
    let overrideCompose = resetFile;
    if (!useReset) {
      const services: Record<string, unknown> = builds.has(service) ? {} : { [service]: { image } };
      for (const [s, b] of builds) {
        const stage = `FROM ${images.get(s)} AS cedarloom\n`;
        writeFileSync(join(folder, `${s}.Dockerfile`), stage);
        services[s] = { build: { context: folder, ...(b.dockerfile === undefined ? { dockerfile_inline: stage } : { dockerfile: join(folder, `${s}.Dockerfile`) }), target: 'cedarloom', pull: false } };
      }
      overrideCompose = join(folder, 'compose.json');
      writeFileSync(overrideCompose, JSON.stringify({ services }, null, 2));
    }
    // The empty list stays, with the files in COMPOSE_FILE, where the dev container CLI looks first for it, so up passes the .env too.
    const all = [...files, overrideCompose];
    if (listed) from = { dockerComposeFile: all };
    else {
      from = { dockerComposeFile: [] };
      process.env['COMPOSE_FILE'] = all.join(delimiter);
    }
  }
  // The engine creates the volume on first use, owned by root: each run makes it writable for the container's user again, and creates
  // it before `up` needs it.
  // A sandbox's package cache is its own: a worker that wrote the one your containers share would run code there.
  const packages = packagesVolume(repository, Boolean(sandbox));
  run(engine, ['run', '--rm', '--user', '0', '--entrypoint', 'chmod', '-v', `${packages}:${PACKAGES_AT}`, image, '1777', PACKAGES_AT]);
  const override = join(gitDir, OVERRIDE);
  writeFileSync(override, JSON.stringify(containerConfig(configuration, from, packages, sandbox && { ...sandbox, workspace, source: realpathSync(workspace) }), null, 2));
  return pass(devcontainer, ['up', ...args, '--override-config', override]);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SCRIPT); } catch { return false; } };
if (isMain()) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command !== 'up') throw new Error('usage: devcontainer.mts up <devcontainer up options>');
    process.exitCode = await up(rest);
  } catch (e) {
    console.error(String((e as Error).message).trim().split('\n')[0]);
    process.exitCode = 2;
  }
}
