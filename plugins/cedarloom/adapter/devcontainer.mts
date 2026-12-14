// A worker's `devcontainer up` with one image per repository and dev container config (docs/runtime-adapters.md#shared-dev-container-image):
// `node devcontainer.mts up <devcontainer up options>`. The dev container CLI names its build after the workspace folder, so each
// worktree would build its own image; this builds the config once as cedarloom-<repo>-<hash>:<key> and starts the worktree's
// container from it, with a package cache volume of that repository. A Compose config runs `devcontainer up` as given.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, IMAGE_PREFIX, program, workerEnv } from './plain.mts';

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

// The image key: the config's files by their path and content, and the lockfiles in the workspace root. The config's files: every
// file of its folder but .env, which initializeCommand may write per worktree, or for a config in the workspace root the config
// alone, and the Dockerfile it names wherever it is. A file that cannot be read counts as missing.
// shortcut: a Dockerfile whose build context copies other repository files is keyed by the lockfiles alone; key the context too when
// a repository needs it.
export function imageKey(configFile: string, config: Record<string, unknown>, workspace: string) {
  const dir = dirname(configFile);
  const dockerfile = (config['build'] as { dockerfile?: string } | undefined)?.dockerfile ?? (config['dockerFile'] as string | undefined);
  const files = [...new Set([
    ...(realpathSync(dir) === realpathSync(workspace) ? [configFile] : readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== '.env').map((f) => join(f.parentPath, f.name))),
    ...(dockerfile ? [resolve(dir, dockerfile)] : []),
  ])];
  const hash = createHash('sha256');
  for (const f of [...files, ...LOCKFILES.map((l) => join(workspace, l))].sort()) {
    let content: Buffer;
    try { content = readFileSync(f); } catch { continue; }
    hash.update(`${relative(workspace, f)}\0`).update(content).update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

// The shared image's repository: the clone's folder name in the characters an image name allows, and a hash of the clone's path, so
// two clones of one name (a fork) differ.
export const imageRepository = (clone: string) => `${IMAGE_PREFIX}${basename(clone).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'repo'}-${createHash('sha256').update(clone).digest('hex').slice(0, 8)}`;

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
  const repository = imageRepository(dirname(realpathSync(git(workspace, 'rev-parse', '--path-format=absolute', '--git-common-dir'))));
  const image = `${repository}:${imageKey(configuration.configFilePath.fsPath, configuration, workspace)}`;
  if (!ok(engine, ['image', 'inspect', image])) {
    const status = pass(devcontainer, ['build', ...shared, '--image-name', image]);
    if (status) return status;
  }
  // The engine creates the volume on first use, owned by root: each run makes it writable for the container's user again.
  const packages = `${repository}-packages`;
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
