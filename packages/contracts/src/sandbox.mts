// The sandbox providers (docs/decisions/0009-providers-by-capability.md): what a plain session worker's agent CLI runs inside. none runs
// it as it is; srt runs it under the pinned srt (@anthropic-ai/sandbox-runtime); podman and docker run it in a container of the
// repository's shared dev container image (packages/providers/src/sandbox/container.mts).
// packages/providers/src/sandbox/devcontainer.mts is the shared dev container image script, no provider of this contract.
// packages/providers/src/sandbox/registry.mts holds the implementations by name.

// An engine network's name, as sandboxNetwork takes it.
export const NETWORK = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
// An OCI runtime's name, as sandboxRuntime takes it: one the engine's own config knows, never a path.
export const RUNTIME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
// A program, its arguments and its whole environment.
export type Command = { file: string; args: string[]; env: NodeJS.ProcessEnv };
// What a sandbox needs to know of a job, each path absolute on the host: the job folder, the worktree, the clone the job was made from
// (repo), whose default branch a container sandbox's dev container config comes from, the CedarLoom plugin folder the worker loads (its host's), the folder whose scripts its brief names (scripts: the
// watcher's own, read only), the install folder of each other plugin the worker loads, more folders and files it reads only, and the host's config home
// (packages/config/src/config.mts configHome). domains: the user config's sandboxDomains. port: that of the proxy the runner hosts for the job's open
// network (packages/providers/src/sandbox/proxy.mts), when proxied. network: the user config's sandboxNetwork, the engine network a container joins instead of the
// engine's own. runtime: the user config's sandboxRuntime, the OCI runtime a container runs under instead of the engine's default. program: the real file of the sandbox's own program, which check found. git: what a sandboxed
// worker commits and pushes with, none of it a secret: gh, git's credential helper on GitHub, the owner's git identity, and the repository provider with the scheme and host of its clone URLs (origin), the one host the worker pushes to; none under none. It
// holds no token: its JSON is in the argv of packages/providers/src/session/plain.mts run. outputs: the folders of earlier flow steps' outputs the worker reads, and
// never writes (a flow step's {{steps.<id>.output}}).
export type SandboxJob = { dir: string; worktree: string; repo: string; plugin: string; scripts: string; plugins: string[]; read: string[]; configHome: string; outputs?: string[]; domains: string[]; port?: number; network?: string; runtime?: string; program?: string; git?: { gh: string; name: string; email: string; provider: string; origin: string } };
// A sandboxed worker's tokens, which reach wrap only: agent, its agent's token from the user config key the agent names
// (workers.claudeToken, workers.codexToken) with the variable its CLI reads it from; providers, the token of each repository and issue
// provider of its repository from workers.tokens, by provider name; app, set where the github one is a GitHub App's, which the runner
// renews in the job's token file (packages/providers/src/sandbox/srt.mts appGh): the worker's gh reads it there at each call.
export type Tokens = { agent: { env: string; value: string }; providers: Record<string, string>; app?: true };
// check: why the sandbox cannot run here, given the real folders a worker writes and the runtime its container needs, or else the real file of its program, if it has one.
// wrap: the command to run in place of command, for job, with tokens; it throws rather than return a command that would run outside
// the sandbox. A sandbox other than none signs with <job>/signing/key, which packages/providers/src/session/credentials.mts stageKey writes before the worker runs. reach: the host
// folders and files its worker reads beside its job, for env (its PATH), the programs it runs and the config home, real paths; none
// for none, whose worker reaches everything. proxied: whether job's network goes through the proxy its runner hosts (job's port).
// excluded: the paths in the worktree its job's clone keeps out of git (info/exclude), which the sandbox may leave behind. remove: drops
// what the sandbox keeps for the job in folder dir outside that folder, as the job goes. end: where the sandbox does not end the
// processes a worker left itself, ends each still in the sandbox of the job in folder dir, also one that left the job's process group;
// it throws an error marked mayRun where one may still run. engine: the container engine whose container
// of the job's worktree holds the worker, which stop, pause and resume reach and the start does not probe: its image can take minutes
// to build, so it starts in the worker's run.
export type SandboxProvider = { name: string; engine?: string; excluded?: string[]; remove?: (dir: string) => void; end?: (dir: string) => void; check: (writable: string[], runtime?: string | null) => { refused: string } | { program?: string }; wrap: (command: Command, job: SandboxJob, tokens?: Tokens) => Command; reach?: (env: NodeJS.ProcessEnv, programs: string[], configHome: string) => string[]; proxied?: (job: SandboxJob) => boolean };

export const SANDBOXES = ['none', 'srt', 'podman', 'docker'];
// The sandboxes that run a worker in a container, which sandboxNetwork and sandboxRuntime apply to.
export const CONTAINER_SANDBOXES = ['podman', 'docker'];
// Whether a container sandbox's runtime (sandboxRuntime) is experimental: CI runs the container engine test under gVisor on Docker alone.
export const experimentalRuntime = (sandbox: string, runtime: string) => !(sandbox === 'docker' && runtime === 'runsc');
