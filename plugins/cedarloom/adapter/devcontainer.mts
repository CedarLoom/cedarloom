// A worker's `devcontainer up` with one image per repository and dev container config (docs/runtime-adapters.md#shared-dev-container-image):
// `node devcontainer.mts up <devcontainer up options>`. The dev container CLI names its build after the workspace folder, so each
// worktree would build its own image; this builds the config once as cedarloom-<repo>:<key> and starts the worktree's container from
// it, with one package cache volume that every such container shares. A Compose config runs `devcontainer up` as given.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// This script, for the briefs that name it.
export const SCRIPT = fileURLToPath(import.meta.url);
// The repository name every shared image starts with, after the engine's localhost/ (Podman).
export const IMAGE_PREFIX = 'cedarloom-';
// The volume every shared container mounts, and where: npm's cache and pnpm's store live under it.
const PACKAGES = 'cedarloom-packages';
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

// The image key: each file under the config's folder by its path and content, and the lockfiles in the workspace root.
// shortcut: a Dockerfile whose build context copies other repository files is keyed by the lockfiles alone; key the context too when
// a repository needs it.
export function imageKey(configDir: string, workspace: string) {
  const hash = createHash('sha256');
  const files = (readdirSync(configDir, { recursive: true }) as string[]).map((f) => join(configDir, f)).filter((f) => statSync(f).isFile());
  // .env is written by initializeCommand per worktree: it names the worktree, not the image.
  for (const f of [...files.filter((f) => basename(f) !== '.env'), ...LOCKFILES.map((l) => join(workspace, l)).filter(existsSync)].sort()) {
    hash.update(`${relative(workspace, f)}\0`).update(readFileSync(f)).update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

// The shared image's name: the clone's folder, in the characters an image name allows, and the key.
export const imageName = (clone: string, key: string) => `${IMAGE_PREFIX}${basename(clone).toLowerCase().replace(/[^a-z0-9_.-]/g, '') || 'repo'}:${key}`;

// The config the container starts from: the workspace's, read and substituted by the dev container CLI, without what the image holds,
// with the package cache volume and the variables that point npm and pnpm at it, which `up` merges with the image's.
export function containerConfig(config: Record<string, unknown>, image: string) {
  return {
    ...Object.fromEntries(Object.entries(config).filter(([k]) => !BUILT.includes(k))),
    image,
    containerEnv: { npm_config_cache: `${PACKAGES_AT}/npm`, npm_config_store_dir: `${PACKAGES_AT}/pnpm` },
    mounts: [{ type: 'volume', source: PACKAGES, target: PACKAGES_AT }],
  };
}

// The value of a --name value option, or undefined.
const option = (args: string[], name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const run = (file: string, args: string[], cwd?: string) => execFileSync(file, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 << 20 });
// A command whose output is the user's: its status is this script's.
const pass = (file: string, args: string[]) => { const r = spawnSync(file, args, { stdio: 'inherit' }); if (r.error) throw r.error; return r.status ?? 1; };
const ok = (file: string, args: string[]) => spawnSync(file, args, { stdio: 'ignore' }).status === 0;

function up(args: string[]) {
  if (args.includes('--override-config')) throw new Error('--override-config is this script\'s: start the container with devcontainer up');
  const workspace = resolve(option(args, '--workspace-folder') ?? '.');
  const engine = option(args, '--docker-path') ?? 'docker';
  const shared = ['--workspace-folder', workspace, ...(['--config', '--docker-path'] as const).flatMap((o) => (option(args, o) ? [o, option(args, o) as string] : []))];
  const { configuration } = JSON.parse(run('devcontainer', ['read-configuration', ...shared])) as { configuration: Record<string, unknown> & { configFilePath: { fsPath: string } } };
  if (configuration['dockerComposeFile']) return pass('devcontainer', ['up', ...args]);
  const git = (...a: string[]) => run('git', a, workspace).trim();
  const image = imageName(dirname(realpathSync(git('rev-parse', '--path-format=absolute', '--git-common-dir'))), imageKey(dirname(configuration.configFilePath.fsPath), workspace));
  if (!ok(engine, ['image', 'inspect', image])) {
    const status = pass('devcontainer', ['build', ...shared, '--image-name', image]);
    if (status) return status;
  }
  // A volume is created owned by root; any container user may write the cache.
  if (!ok(engine, ['volume', 'inspect', PACKAGES])) {
    run(engine, ['volume', 'create', PACKAGES]);
    run(engine, ['run', '--rm', '--user', '0', '--entrypoint', 'chmod', '-v', `${PACKAGES}:${PACKAGES_AT}`, image, '1777', PACKAGES_AT]);
  }
  // In the worktree's own git folder: beside no other worktree's, and outside the work tree.
  const override = join(git('rev-parse', '--absolute-git-dir'), 'cedarloom-devcontainer.json');
  writeFileSync(override, JSON.stringify(containerConfig(configuration, image), null, 2));
  return pass('devcontainer', ['up', ...args, '--override-config', override]);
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
