// The sandbox providers (docs/decisions/0009-providers-by-capability.md): what a plain session worker's agent CLI runs inside. none runs
// it as it is; srt runs it under the pinned srt (@anthropic-ai/sandbox-runtime). devcontainer.mts beside this file is the shared dev
// container image script, no provider of this contract.
import { none } from './none.mts';
import { srt } from './srt.mts';

// A program, its arguments and its whole environment.
export type Command = { file: string; args: string[]; env: NodeJS.ProcessEnv };
// What a sandbox needs to know of a job, each path absolute on the host: the job folder, the worktree, the CedarLoom plugin folder,
// the install folder of each other plugin the worker loads, more folders and files it reads only, and the host's config home
// (core/config.mts configHome). domains: the user config's sandboxDomains. port: that of the proxy the runner hosts for the job's open
// network (proxy.mts), when proxied. program: the real file of the sandbox's own program, which check found. git: what a sandboxed
// worker commits and pushes with, none of it a secret: gh, git's credential helper, and the owner's git identity; none under none. It
// holds no token: its JSON is in the argv of plain.mts run.
export type SandboxJob = { dir: string; worktree: string; plugin: string; plugins: string[]; read: string[]; configHome: string; domains: string[]; port?: number; program?: string; git?: { gh: string; name: string; email: string } };
// A sandboxed worker's tokens, which reach wrap and tokens only: claude from the user config's workers.claudeToken; providers, the
// token of each repository and issue provider of its repository from workers.tokens, by provider name, a GitHub App's minted one
// included.
export type Tokens = { claude: string; providers: Record<string, string> };
// check: why the sandbox cannot run here, given the real folders a worker writes, or else the real file of its program, if it has one.
// wrap: the command to run in place of command, for job, with tokens; it throws rather than return a command that would run outside
// the sandbox. A sandbox other than none signs with <job>/signing/key, which plain.mts writes before the worker runs. tokens: hands
// tokens to the worker's CLIs where they read them, for the host env names; wrap calls it, and run again with each renewed token.
// reach: the host folders and files its worker reads beside its job, for env (its PATH), the programs it runs and the config home,
// real paths; none for none, whose worker reaches everything. proxied: whether job's network goes through the proxy its runner hosts
// (job's port). excluded: the paths in the worktree its job's clone keeps out of git (info/exclude), which the sandbox may leave
// behind. remove: drops what the sandbox keeps for the job in folder dir outside that folder, as the job goes.
export type SandboxProvider = { name: string; excluded?: string[]; remove?: (dir: string) => void; check: (writable: string[]) => { refused: string } | { program?: string }; wrap: (command: Command, job: SandboxJob, tokens?: Tokens) => Command; tokens?: (job: SandboxJob, tokens: Tokens, env: NodeJS.ProcessEnv) => void; reach?: (env: NodeJS.ProcessEnv, programs: string[], configHome: string) => string[]; proxied?: (job: SandboxJob) => boolean };

export const SANDBOXES = ['none', 'srt'];
const PROVIDERS: Record<string, SandboxProvider> = { none, srt };
// The provider of a configured name; throws on a name it does not know.
export const sandbox = (name: string) => {
  const found = SANDBOXES.includes(name) ? PROVIDERS[name] : undefined;
  if (!found) throw new Error(`usage: --sandbox must be one of ${SANDBOXES.join(', ')}`);
  return found;
};
