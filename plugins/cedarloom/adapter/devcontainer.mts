// A worker's `devcontainer up` with one image per repository and dev container config (docs/runtime-adapters.md#shared-dev-container-image):
// `node devcontainer.mts up <devcontainer up options>`. The dev container CLI names its build after the workspace folder, so each
// worktree would build its own image; this builds the config once as cedarloom-<repo>-<hash>:<key> and starts the worktree's
// container from it, with a package cache volume of that repository. A Compose config runs `devcontainer up` as given.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIEF, git, IMAGE_PREFIX, packagesVolume, program, RESULT, workerEnv } from './plain.mts';

// This script, for the briefs that name it.
export const SCRIPT = fileURLToPath(import.meta.url);
// Where each container mounts its repository's package cache volume: npm's cache and pnpm's store live under it.
const PACKAGES_AT = '/cedarloom-packages';
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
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
// worktree. Sources outside the context, URLs and heredocs take none. A Dockerfile that cannot be read takes none.
export function contextFiles(dockerfile: string, context: string) {
  let text: string;
  try { text = readFileSync(dockerfile, 'utf8'); } catch { return []; }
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
  for (const file of [`${dockerfile}.dockerignore`, join(context, '.dockerignore')]) {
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

// The image key: the config's files by their path and content, the files its Dockerfile takes from its build context (contextFiles)
// but those each worktree has its own of (the brief, the result file and the config folder's .env), and the lockfiles in the workspace
// root. The config's files: every file of its folder but .env, which initializeCommand may write per worktree, or for a config in the
// workspace root the config alone, and the Dockerfile it names wherever it is. A file that cannot be read counts as missing.
export function imageKey(configFile: string, config: Record<string, unknown>, workspace: string) {
  const dir = dirname(configFile);
  const build = config['build'] as { dockerfile?: string; context?: string } | undefined;
  const dockerfile = build?.dockerfile ?? (config['dockerFile'] as string | undefined);
  const context = resolve(dir, build?.context ?? (config['context'] as string | undefined) ?? '.');
  // Compared by real path: the workspace and the config's folder may name one folder through a link.
  const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
  const own = [join(real(workspace), BRIEF), join(real(workspace), RESULT), join(real(dir), '.env')], realContext = real(context);
  const files = [...new Set([
    ...(realpathSync(dir) === realpathSync(workspace) ? [configFile] : readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== '.env').map((f) => join(f.parentPath, f.name))),
    ...(dockerfile ? [resolve(dir, dockerfile), ...contextFiles(resolve(dir, dockerfile), context).filter((f) => !own.includes(join(realContext, relative(context, f))))] : []),
  ])];
  const hash = createHash('sha256');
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

// The config the container starts from: the workspace's, read and substituted by the dev container CLI, without what the image holds,
// with the package cache volume and the variables that point npm and pnpm at it, which `up` merges with the image's.
export function containerConfig(config: Record<string, unknown>, image: string, packages: string) {
  return {
    ...Object.fromEntries(Object.entries(config).filter(([k]) => !BUILT.includes(k))),
    image,
    containerEnv: { npm_config_cache: `${PACKAGES_AT}/npm`, npm_config_store_dir: `${PACKAGES_AT}/pnpm` },
    mounts: [{ type: 'volume', source: packages, target: PACKAGES_AT }],
  };
}

// The value of option name, as `--name value` or `--name=value`, or undefined.
const option = (args: string[], name: string) => {
  const i = args.findIndex((a) => a === name || a.startsWith(`${name}=`));
  return i < 0 ? undefined : args[i] === name ? args[i + 1] : args[i]?.slice(name.length + 1);
};
const run = (file: string, args: string[]) => execFileSync(file, args, { encoding: 'utf8', env: workerEnv(), stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 << 20, windowsHide: true });
// A command whose output is the user's: its status is this script's.
const pass = (file: string, args: string[]) => { const r = spawnSync(file, args, { env: workerEnv(), stdio: 'inherit', windowsHide: true }); if (r.error) throw r.error; return r.status ?? 1; };
const ok = (file: string, args: string[]) => spawnSync(file, args, { env: workerEnv(), stdio: 'ignore', windowsHide: true }).status === 0;

function up(args: string[]) {
  if (args.some((a) => a === '--override-config' || a.startsWith('--override-config='))) throw new Error('--override-config is this script\'s: start the container with devcontainer up');
  const workspace = resolve(option(args, '--workspace-folder') ?? '.');
  const docker = option(args, '--docker-path') ?? 'docker';
  const engine = isAbsolute(docker) ? docker : program(docker);
  const devcontainer = program('devcontainer');
  const shared = ['--workspace-folder', workspace, ...(['--config', '--docker-path'] as const).flatMap((o) => { const v = option(args, o); return v === undefined ? [] : [o, v]; })];
  const { configuration } = JSON.parse(run(devcontainer, ['read-configuration', ...shared])) as { configuration: Record<string, unknown> & { configFilePath: { fsPath: string } } };
  if (configuration['dockerComposeFile']) return pass(devcontainer, ['up', ...args]);
  const repository = imageRepository(workspace);
  const image = `${repository}:${imageKey(configuration.configFilePath.fsPath, configuration, workspace)}`;
  if (!ok(engine, ['image', 'inspect', image])) {
    const status = pass(devcontainer, ['build', ...shared, '--image-name', image]);
    if (status) return status;
  }
  // The engine creates the volume on first use, owned by root: each run makes it writable for the container's user again.
  const packages = packagesVolume(repository);
  run(engine, ['run', '--rm', '--user', '0', '--entrypoint', 'chmod', '-v', `${packages}:${PACKAGES_AT}`, image, '1777', PACKAGES_AT]);
  // In the worktree's own git folder: beside no other worktree's, and outside the work tree.
  const override = join(git(workspace, 'rev-parse', '--absolute-git-dir'), 'cedarloom-devcontainer.json');
  writeFileSync(override, JSON.stringify(containerConfig(configuration, image, packages), null, 2));
  return pass(devcontainer, ['up', ...args, '--override-config', override]);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SCRIPT); } catch { return false; } };
if (isMain()) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command !== 'up') throw new Error('usage: devcontainer.mts up <devcontainer up options>');
    process.exitCode = up(rest);
  } catch (e) {
    console.error(String((e as Error).message).trim().split('\n')[0]);
    process.exitCode = 2;
  }
}
