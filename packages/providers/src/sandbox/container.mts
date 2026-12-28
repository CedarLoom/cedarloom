// The container sandbox providers: run a Claude Code, Codex or Antigravity (experimental, untested live) worker in a container of its repository's shared dev container image
// (devcontainer.mts) on a container engine, podman or docker. The container starts once per job, from the default branch's dev container config
// (defaultConfig), and mounts the worktree, the job's home and temp folder at the paths the worker is given, with its settings, signing
// key, brief, plugins and user config read-only. The agent's CLI, gh and Node.js are pinned Linux builds that the runner downloads,
// checks against their SHA-256 or SHA-512 pin and copies into the engine's tools volume, which the container mounts read-only, never
// filled from an image (nocopy). The container joins the engine's own network, or the one sandboxNetwork names, and runs under the engine's default runtime, or the one sandboxRuntime names (experimental). Its tokens reach it through the engine's exec --env NAME,
// never in an argument. Usage of the runner, which wrap's command runs: node container.mts run <spec JSON>.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executable, hookFreeGit } from '@cedarloom/shared/git';
import type { SandboxProvider } from '@cedarloom/contracts/sandbox';
import { AGENTS, HOSTS, type Agent } from '@cedarloom/hosts/registry';
import { ENV_FILE, repinEnv } from '../session/pinned-env.mts';
import { appGh, configFiles, configReads, gitEnv, hostVars, outputReads, tokenEnv, writeAppGh } from './srt.mts';
import { PROVIDER_ENV } from '@cedarloom/config/policy';

const { dirname, extname, join } = posix;

const SCRIPT = fileURLToPath(import.meta.url);
const DEVCONTAINER = fileURLToPath(new URL('devcontainer.mts', import.meta.url));
// The dev container configs a sandbox container or a regenerate job starts from, by their path in the repository.
export const DEV_CONFIGS = ['.devcontainer/devcontainer.json', '.devcontainer.json'];
// The variables the dev container CLI and the engine get: what they need to reach the engine and nothing else, so a config's
// ${localEnv:...} reads no token, key or proxy password of this machine.
export const ENGINE_VARS = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'COMPOSE_PROJECT_NAME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY', 'CONTAINER_HOST', 'CONTAINER_CONNECTION', 'CONTAINERS_CONF', 'CONTAINERS_STORAGE_CONF', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']);
export const engineEnv = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([k]) => ENGINE_VARS.has(k)));

// The engine's volume of pinned tools, where the container mounts it read-only. Each mount is nocopy: the engine would otherwise fill
// the empty volume with what an image holds at that path.
const TOOLS_VOLUME = 'cedarloom-tools';
const TOOLS_AT = '/cedarloom-tools';
const TOOLS_MOUNT = `${TOOLS_VOLUME}:${TOOLS_AT}:ro,nocopy`;
// The file the runner copies into a tool's folder after the tool: a folder without it is no finished install.
const INSTALLED = '.cedarloom-installed';
type Arch = 'x64' | 'arm64';
// The pinned Linux builds, glibc ones and Codex's static musl one, with the SHA-256 of each archive from the publisher's checksums
// (Node.js SHASUMS256.txt, gh's checksums.txt, the npm registry's integrity of Claude Code's and Codex's platform packages), or the
// SHA-512 Antigravity's install manifest publishes. Each archive's top folder goes, but a flat one's, which holds its program alone;
// bin is the folder of its programs in the rest, for a processor where it differs. Bumped by hand, as srt is.
const TOOLS = {
  node: { version: '24.24.0', bin: 'bin', url: (a: Arch) => `https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-${a}.tar.gz`, sha256: { x64: 'dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937', arm64: 'b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8' } },
  gh: { version: '2.108.0', bin: 'bin', url: (a: Arch) => `https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_linux_${a === 'x64' ? 'amd64' : 'arm64'}.tar.gz`, sha256: { x64: '09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e', arm64: '46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02' } },
  claude: { version: '2.1.357', bin: '', url: (a: Arch) => `https://registry.npmjs.org/@anthropic-ai/claude-code-linux-${a}/-/claude-code-linux-${a}-2.1.357.tgz`, sha256: { x64: 'd6171f94a00222373b9d7ee93b5c052f1d89776c0b549e55e286626a1c430c56', arm64: '1e18831ba695120ca3ccb07ddb3e395097d5c92c4a4902959d22f58c89e8b147' } },
  antigravity: { version: '1.5.32', bin: '', flat: true, url: (a: Arch) => `https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.32-6473668667244544/${a === 'x64' ? 'linux-x64/cli_linux_x64' : 'linux-arm/cli_linux_arm64'}.tar.gz`, sha512: { x64: 'f6ad9a71eaedf44327e9923336b5997566d2c42a960871b7dc900b38fd6a8087b37f5d2a69d155ef885292c76de655cd70d0c4c29c9e0f5592bb7f6895125545', arm64: 'b70c88fcc428517080a2b3978b517a85bcbded6ce90d72feb7b377ee3561536fcb58a18e4a250cc853ca2ee06a338a592541c940ae51c905bf6beec41232ee16' } },
  codex: { version: '0.180.0', bin: (a: Arch) => `vendor/${a === 'x64' ? 'x86_64' : 'aarch64'}-unknown-linux-musl/bin`, url: (a: Arch) => `https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-linux-${a}.tgz`, sha256: { x64: '237ce4730665925c4d49d870daf3a26605a24fdc60987abc939c47085ab44571', arm64: 'c023b0091a4ecbd300f3dccdda38c65b325149569afd3b23878a151ee6372c12' } },
} as const;
type Tool = keyof typeof TOOLS;
// A tool's folder in the volume, for one processor.
const toolDir = (tool: Tool, arch: Arch) => `${TOOLS_AT}/${tool}-${TOOLS[tool].version}-${arch}`;
const toolBin = (tool: Tool, arch: Arch) => {
  const bin: string | ((a: Arch) => string) = TOOLS[tool].bin;
  return join(toolDir(tool, arch), typeof bin === 'string' ? bin : bin(arch)).replace(/\/$/, '');
};

// An agent whose CLI a container runs: one with a pinned build here and its container facts in packages/hosts.
type BoxedAgent = Agent & Tool;
const isBoxed = (agent: Agent): agent is BoxedAgent => HOSTS[agent].container !== null && agent in TOOLS;

// What the runner gets from wrap, none of it a secret: the engine's real file, the job folder, the worktree, the clone the job came
// from, the mounts, network and runtime of the container, the CLI's variables but its tokens, the names of its tokens, which it takes from its own environment, the tool of
// the agent and its arguments. app: where the github token is a GitHub App's, the variable the job's gh puts it in (srt.mts appGh).
type Spec = { engine: string; dir: string; worktree: string; repo: string; mounts: string[]; network?: string; runtime?: string; env: Record<string, string>; secrets: string[]; agent: BoxedAgent; args: string[]; app?: string };
// The job's container, as the first run's start found it, kept in the job folder for the resume: its id, user, folder and processor.
type Started = { id: string; user: string; folder: string; arch: Arch };

const within = (path: string, root: string) => path === root || path.startsWith(`${root}/`);
const real = (path: string) => { try { return realpathSync(path); } catch { return null; } };
const must = (path: string) => {
  const found = real(path);
  if (!found) throw new Error(`${path} does not resolve`);
  return found;
};

// The bytes of a regular file, opened without following a link or waiting on a FIFO; null for anything else.
function regular(path: string) {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return null; }
  try { return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : null; } finally { closeSync(fd); }
}

// The default branch's dev container config, which the job's container starts from: the first of DEV_CONFIGS that the commit of
// repo's origin/HEAD holds, read from the clone the job came from, which no worker writes, and exported with its folder into the job
// folder, which no container mounts. The worker's branch and the job clone's refs, which the worker writes, choose nothing. root: the
// export's top folder, which stands for the repository's top. Throws when there is none.
function defaultConfig(repo: string, dir: string) {
  // From the clone's top: git archive takes its paths from the folder it runs in.
  const g = hookFreeGit(hookFreeGit(repo)('rev-parse', '--show-toplevel').trim());
  let head: string;
  try { head = g('rev-parse', '--verify', '--quiet', 'refs/remotes/origin/HEAD^{commit}').trim(); } catch { throw new Error(`${repo} has no origin/HEAD, which names the default branch: run git remote set-head origin --auto there`); }
  const path = DEV_CONFIGS.find((p) => { try { g('cat-file', '-e', `${head}:${p}`); return true; } catch { return false; } });
  if (!path) throw new Error(`the default branch holds no dev container config (${DEV_CONFIGS.join(' or ')}), and a container sandbox starts from its shared image`);
  const root = join(dir, 'config'), archive = join(dir, 'config.tar');
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { mode: 0o700 });
  try {
    g('archive', '--format=tar', '-o', archive, head, path.includes('/') ? dirname(path) : path);
    execFileSync(executable('tar') as string, ['-xf', archive, '-C', root], { stdio: ['ignore', 'ignore', 'pipe'] });
  } finally { rmSync(archive, { force: true }); }
  return { config: join(root, path), root };
}

// A bind mount of the real file source at target in the container, as the engine's --mount takes it. A comma would split it.
const bind = (source: string, target: string, readonly: boolean) => {
  for (const path of [source, target]) if (path.includes(',')) throw new Error(`${path} holds a comma, which a mount cannot take`);
  return `type=bind,source=${source},target=${target}${readonly ? ',readonly' : ''}`;
};
// path at the same path in the container, from its real file: the worker opens the paths it is given, which a link may lead elsewhere.
const at = (path: string, readonly: boolean) => bind(must(path), path, readonly);

// The job's folders the worker writes, made in the job folder: the private home, with its .claude (CLAUDE_CONFIG_DIR), .codex
// (CODEX_HOME) and .config/gh (GH_CONFIG_DIR), and the agent's mount points in it (points: a folder or a file each), made at the first
// wrap only, as the worker writes it after and no host write follows its links; and the temp folder. An engine would make a missing
// mount point itself, as root under a rootful engine, which cleanup could not remove.
function prepare(dir: string, points: { path: string; folder: boolean }[]) {
  let first = true;
  try { mkdirSync(join(dir, 'home'), { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; first = false; }
  if (first) {
    for (const sub of ['home/.claude', 'home/.codex', 'home/.config', 'home/.config/gh']) mkdirSync(join(dir, sub), { mode: 0o700 });
    for (const { path, folder } of points) {
      mkdirSync(folder ? path : dirname(path), { recursive: true, mode: 0o700 });
      if (!folder) writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
    }
  }
  mkdirSync(join(dir, 'tmp'), { recursive: true, mode: 0o700 });
  for (const sub of ['home', 'tmp']) if (!lstatSync(join(dir, sub)).isDirectory()) throw new Error(`${join(dir, sub)} is no folder: the worker replaced it`);
}

// The names in Docker's list of runtimes, none for any other answer.
const knownRuntimes = (json: string) => { try { return Object.keys(JSON.parse(json) as object); } catch { return []; } };

// A container sandbox provider on engine: wrap's command is this script's runner with the job's spec, and the tokens in its
// environment by name.
function provider(engine: string): SandboxProvider {
  return {
    name: engine,
    engine,
    // The engine from PATH, as its real file, which no worker can change, and which answers and knows runtime, where one is given; the dev container CLI, which starts the
    // container, and tar, which unpacks the tools, from PATH.
    check(writable, runtime) {
      if (process.platform !== 'darwin' && process.platform !== 'linux') return { refused: `${engine} runs workers on macOS and Linux only, and this machine runs ${process.platform}` };
      const found = executable(engine);
      const file = found ? real(found) : null;
      if (!file) return { refused: `${engine} is in no absolute folder of PATH: install it` };
      const shut = writable.find((folder) => within(file, folder) || within(folder, file));
      if (shut !== undefined) return { refused: `${engine}'s ${file} lies in ${shut}, which a worker can write` };
      for (const tool of ['devcontainer', 'tar']) if (!executable(tool)) return { refused: `${tool} is in no absolute folder of PATH, and a ${engine} sandbox needs it: install it` };
      // Podman takes the runtime for this call and names the one it would use; Docker lists those its daemon knows.
      const args = !runtime ? ['info'] : engine === 'podman' ? ['--runtime', runtime, 'info', '--format', '{{.Host.OCIRuntime.Name}}'] : ['info', '--format', '{{json .Runtimes}}'];
      const ran = spawnSync(file, args, { env: engineEnv(process.env), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000, killSignal: 'SIGKILL' });
      // Podman's remote client, the only one on macOS, has no --runtime.
      if (runtime && /unknown flag: --runtime/.test(ran.stderr)) return { refused: `this ${engine} is a remote client, as on macOS, and cannot choose a container's runtime: unset sandboxRuntime, or run the worker on Linux` };
      const said = runtime ? ran.stderr?.trim().split('\n').at(-1)?.slice(0, 300) : '';
      if (ran.status !== 0) return { refused: `${engine} info ${ran.error ? `failed (${ran.error.message})` : `exited with ${ran.status ?? ran.signal}`}: ${runtime ? `start the engine and give it the runtime ${runtime}, which sandboxRuntime names${said ? ` (${said})` : ''}` : 'start the engine'}` };
      if (runtime && !(engine === 'podman' ? ran.stdout.trim() === runtime : knownRuntimes(ran.stdout).includes(runtime))) return { refused: `${engine} knows no runtime ${runtime}, which sandboxRuntime names: add it to the engine` };
      return { program: file };
    },
    // A Claude Code, Codex or Antigravity worker on its configured tokens, gh, identity and signing key, which it refuses without, and
    // with an engine that is no longer the real file check found. A CLI that takes worker settings loads each plugin from its install
    // folder (--plugin-dir) with the job's settings; another loads CedarLoom from the folder its container facts name, mounted with the
    // config file they give; all read-only.
    wrap(command, job, tokens) {
      if (!job.git || !tokens?.agent.value || !Object.keys(tokens.providers).length || Object.values(tokens.providers).some((t) => !t)) throw new Error(`${engine}: a worker needs its agent's token, a token for each of its providers, gh and git identity`);
      if (!job.program || real(job.program) !== job.program) throw new Error(`${engine}: ${job.program ?? 'no program'} is not the real engine file the start checked`);
      const agent = AGENTS.filter(isBoxed).find((a) => HOSTS[a].program === command.file.split('/').at(-1));
      const host = agent && HOSTS[agent].container;
      if (!host) throw new Error(`${engine}: runs Claude Code, Codex and Antigravity workers only`);
      const { dir, worktree } = job;
      must(worktree);
      const key = join(dir, 'signing', 'key');
      if (!lstatSync(key, { throwIfNoEntry: false })?.isFile()) throw new Error(`${engine}: the signing key ${key} is no file`);
      const home = join(dir, 'home'), tmp = join(dir, 'tmp');
      const plugins = [must(job.plugin), ...job.plugins.map(must)];
      const { plugin, config } = host;
      // The CLI's config file and its source in the job folder, as codex.toml.
      const file = config && { source: join(dir, `${agent}${extname(config.path)}`), at: join(home, config.path), text: config.text };
      prepare(dir, [...(plugin === null ? [] : [{ path: join(home, plugin), folder: true }]), ...(file ? [{ path: file.at, folder: false }] : [])]);
      if (file) writeFileSync(file.source, file.text, { mode: 0o644 });
      const own = plugin === null
        ? { mounts: [join(dir, 'settings.json'), join(dir, ENV_FILE), ...plugins].map((p) => at(p, true)), args: plugins.flatMap((d) => ['--plugin-dir', d]) }
        : { mounts: [bind(plugins[0] as string, join(home, plugin), true), ...(file ? [bind(must(file.source), file.at, true)] : [])], args: host.args };
      // A GitHub App's token reaches gh and git through the job's own gh, which the runner writes for the container's gh.
      const app = appGh(dir, tokens);
      const mounts = [
        at(home, false), at(tmp, false), ...(app ? [at(app, true)] : []),
        ...[key, join(worktree, '.cedarloom', 'brief.md')].map((p) => at(p, true)), ...own.mounts,
        // The scripts the brief names by the watcher's plugin folder, at that path, where the worker's own plugin is not mounted there.
        ...(plugin === null && plugins.includes(must(job.scripts)) ? [] : [at(must(job.scripts), true)]),
        ...configFiles(job.configHome).map((f) => bind(f.real, f.at, true)),
        ...outputReads(job).map((o) => bind(o.real, o.at, true)),
      ];
      // gh's path in the container is known only with its processor: git's helper finds it on PATH, which the runner sets.
      const git = gitEnv('gh', key, job.git, home, 'ssh-keygen');
      const secrets = tokenEnv(command.env, tokens);
      const env = {
        ...hostVars(command.env),
        HOME: home, TMPDIR: tmp, ...host.env(home), XDG_CONFIG_HOME: job.configHome, ...git, CEDARLOOM_SANDBOX: engine,
      };
      const spec: Spec = { engine: job.program, dir, worktree, repo: job.repo, mounts, ...(job.network ? { network: job.network } : {}), ...(job.runtime ? { runtime: job.runtime } : {}), env, secrets: Object.keys(secrets), agent, args: [...own.args, ...command.args], ...(app ? { app: PROVIDER_ENV['github']!.token(command.env['GH_HOST'] || undefined) } : {}) };
      return { file: process.execPath, args: [SCRIPT, 'run', JSON.stringify(spec)], env: { ...engineEnv(command.env), ...secrets } };
    },
    reach: (_env, _programs, configHome) => configReads(configHome),
  };
}

export const podman = provider('podman');
export const docker = provider('docker');

// The runner's engine calls, with the engine's variables alone; one that fails throws with its stderr's last line.
const call = (spec: Spec, args: string[], input?: string) => execFileSync(spec.engine, args, { env: engineEnv(process.env), encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).trim();

// Starts the job's container: the default branch config's shared image through devcontainer.mts up with the sandbox's mounts, tools
// volume and network, each container of the job's worktree that was there before removed (up finds none of another job's config), and
// its tools installed. A config with an
// initializeCommand or Compose is refused there. up's own output goes to the job's log.
async function start(spec: Spec): Promise<Started> {
  const { config, root } = defaultConfig(spec.repo, spec.dir);
  const former = call(spec, ['ps', '-a', '-q', '--filter', `label=devcontainer.local_folder=${spec.worktree}`]).split('\n').filter(Boolean);
  if (former.length) call(spec, ['rm', '-f', ...former]);
  const sandbox = join(spec.dir, 'sandbox.json');
  writeFileSync(sandbox, JSON.stringify({ mounts: spec.mounts, volumes: [TOOLS_MOUNT], repo: spec.repo, root, ...(spec.network ? { network: spec.network } : {}), ...(spec.runtime ? { runtime: spec.runtime } : {}) }), { mode: 0o600 });
  const up = spawnSync(process.execPath, [DEVCONTAINER, 'up', '--workspace-folder', spec.worktree, '--config', config, '--docker-path', spec.engine, '--remove-existing-container', '--sandbox', sandbox], { cwd: spec.worktree, env: engineEnv(process.env), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 << 20 });
  if (up.status !== 0) throw new Error(`the container did not start: devcontainer.mts up ${up.error ? up.error.message : `exited with ${up.status ?? up.signal}`}`);
  const out = JSON.parse(up.stdout.trim().split('\n').at(-1) ?? '') as { outcome?: string; containerId?: string; remoteUser?: string; remoteWorkspaceFolder?: string };
  if (out.outcome !== 'success' || !out.containerId || !out.remoteUser || out.remoteWorkspaceFolder !== spec.worktree) throw new Error(`the container did not start: devcontainer up printed ${up.stdout.trim().slice(-300)}`);
  const machine = call(spec, ['exec', out.containerId, 'uname', '-m']);
  const arch = machine === 'x86_64' ? 'x64' : machine === 'aarch64' ? 'arm64' : null;
  if (!arch) throw new Error(`the container runs on ${machine.slice(0, 40)}, and the pinned tools are for x86_64 and aarch64`);
  const missing = spawnSync(spec.engine, ['exec', out.containerId, 'sh', '-c', 'for p in git ssh-keygen; do command -v "$p" >/dev/null || echo "$p"; done'], { env: engineEnv(process.env), encoding: 'utf8' });
  if (missing.status !== 0 || missing.stdout.trim()) throw new Error(`the image lacks ${missing.stdout.trim().split('\n').join(', ') || 'a shell'}, which a sandboxed worker commits and signs with: add git and openssh-client to it`);
  const image = call(spec, ['inspect', '--type', 'container', '--format', '{{.Image}}', out.containerId]);
  for (const tool of ['node', 'gh', spec.agent] as Tool[]) await install(spec, out.containerId, image, tool, arch);
  return { id: out.containerId, user: out.remoteUser, folder: out.remoteWorkspaceFolder, arch };
}

// Installs tool for arch into the tools volume unless the container finds it there: the archive downloaded and checked against its
// pin, unpacked on the host in a private folder of the job folder, which no container mounts, then copied into the volume through a
// container of image that never starts, the INSTALLED file last.
async function install(spec: Spec, id: string, image: string, tool: Tool, arch: Arch) {
  const folder = toolDir(tool, arch);
  if (spawnSync(spec.engine, ['exec', id, 'test', '-f', `${folder}/${INSTALLED}`], { env: engineEnv(process.env), stdio: 'ignore' }).status === 0) return;
  const url = TOOLS[tool].url(arch);
  const response = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const pin = TOOLS[tool];
  const [hash, want] = 'sha512' in pin ? ['sha512', pin.sha512[arch]] : ['sha256', pin.sha256[arch]];
  const sum = createHash(hash).update(bytes).digest('hex');
  if (sum !== want) throw new Error(`${url} has ${hash.toUpperCase()} ${sum}, not the pinned ${want}`);
  const stage = join(spec.dir, `tools-${randomUUID()}`);
  mkdirSync(stage, { mode: 0o700 });
  const helper = call(spec, ['create', '--volume', `${TOOLS_VOLUME}:${TOOLS_AT}:nocopy`, image]);
  try {
    const unpacked = join(stage, folder.split('/').at(-1) as string);
    mkdirSync(unpacked, { mode: 0o755 });
    // The checked bytes go to tar on stdin: no file is written from the download, and INSTALLED names the pin it matched.
    execFileSync(executable('tar') as string, ['-xzf', '-', '-C', unpacked, ...('flat' in pin ? [] : ['--strip-components=1'])], { input: bytes, stdio: ['pipe', 'ignore', 'pipe'], maxBuffer: 64 << 20 });
    writeFileSync(join(stage, INSTALLED), `${url} ${want}\n`, { mode: 0o644 });
    call(spec, ['cp', unpacked, `${helper}:${TOOLS_AT}/`]);
    call(spec, ['cp', join(stage, INSTALLED), `${helper}:${folder}/${INSTALLED}`]);
  } finally {
    spawnSync(spec.engine, ['rm', '-f', helper], { env: engineEnv(process.env), stdio: 'ignore' });
    rmSync(stage, { recursive: true, force: true });
  }
}

// Removes the container id and throws unless the engine itself says it runs under the spec's runtime, in Podman's field or else
// Docker's: the worker and its tokens reach none under another.
function holdRuntime(spec: Spec, id: string) {
  if (!spec.runtime) return;
  const [found] = JSON.parse(call(spec, ['inspect', '--type', 'container', id])) as { OCIRuntime?: string; HostConfig?: { Runtime?: string } }[];
  const runtime = found?.OCIRuntime ?? found?.HostConfig?.Runtime;
  if (runtime === spec.runtime) return;
  call(spec, ['rm', '-f', id]);
  throw new Error(`the container ran under the runtime ${runtime ?? 'unknown'}, not ${spec.runtime}, which sandboxRuntime names, and was removed`);
}

// The runner: starts the job's container at its first run, kept in container.json in the job folder, then runs the agent's CLI there
// with the spec's variables, its tokens by name from this process's environment and the pinned tools first on PATH, after the job's
// own gh where its github token is a GitHub App's. The resume runs
// in the container the first run started, never one a changed config would start. Its exit code is the CLI's.
async function run(spec: Spec) {
  const file = join(spec.dir, 'container.json');
  const kept = regular(file);
  const started = kept === null ? await start(spec) : JSON.parse(kept) as Started;
  holdRuntime(spec, started.id);
  if (kept === null) writeFileSync(file, JSON.stringify(started), { mode: 0o600, flag: 'wx' });
  if (spec.app) writeAppGh(spec.dir, join(toolBin('gh', started.arch), 'gh'), spec.app);
  const path = [...(spec.app ? [join(spec.dir, 'app')] : []), toolBin(spec.agent, started.arch), toolBin('gh', started.arch), toolBin('node', started.arch)].join(':');
  const vars = [...Object.entries(spec.env).flatMap(([k, v]) => ['--env', `${k}=${v}`]), ...spec.secrets.flatMap((k) => ['--env', k])];
  const inside = (command: string[], stdout: 'inherit' | 'pipe') => spawnSync(spec.engine, ['exec', '--user', started.user, '--workdir', started.folder, ...vars, started.id, '/bin/sh', '-c', 'PATH="$0:$PATH" exec "$@"', path, ...command], { env: { ...engineEnv(process.env), ...Object.fromEntries(spec.secrets.map((k) => [k, process.env[k]])) }, encoding: 'utf8', stdio: ['ignore', stdout, 'inherit'] });
  if (HOSTS[spec.agent].workerSettings) {
    // The worker's settings pin its environment to the one in the container, which its image and these variables make.
    const seen = inside(['node', '-e', 'process.stdout.write(JSON.stringify(process.env))'], 'pipe');
    if (seen.status !== 0) throw new Error('the environment in the container was not read');
    repinEnv(join(spec.dir, 'settings.json'), spec.worktree, JSON.parse(seen.stdout) as NodeJS.ProcessEnv, { user: false });
  }
  const r = inside([spec.agent, ...spec.args], 'inherit');
  if (r.error) throw r.error;
  return r.status ?? 1;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SCRIPT); } catch { return false; } };
if (isMain()) {
  const [command, spec] = process.argv.slice(2);
  try {
    if (command !== 'run' || spec === undefined) throw new Error('usage: container.mts run <spec JSON>');
    process.exitCode = await run(JSON.parse(spec) as Spec);
  } catch (e) {
    console.error(`container sandbox: ${String((e as Error).message).trim().split('\n')[0]}`);
    process.exitCode = 2;
  }
}
