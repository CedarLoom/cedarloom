// The sandbox providers (docs/decisions/0009-providers-by-capability.md): what a plain session worker's agent CLI runs inside. none runs
// it as it is; seatbelt runs it under macOS's sandbox-exec. devcontainer.mts beside this file is the shared dev container image script,
// no provider of this contract.
import { none } from './none.mts';
import { seatbelt } from './seatbelt.mts';

// A program, its arguments and its whole environment.
export type Command = { file: string; args: string[]; env: NodeJS.ProcessEnv };
// What a sandbox needs to know of a job, each path absolute on the host: the job folder, the worktree, the repository's shared git
// folder, the CedarLoom plugin folder, the install folder of each other plugin the worker loads, more folders and files it reads only,
// and the host's config home (core/config.mts configHome).
export type SandboxJob = { dir: string; worktree: string; commonDir: string; plugin: string; plugins: string[]; read: string[]; configHome: string };
// check: why the sandbox cannot run here, null when it can. wrap: the command to run in place of command, for job; it throws rather
// than return a command that would run outside the sandbox.
export type SandboxProvider = { name: string; check: () => string | null; wrap: (command: Command, job: SandboxJob) => Command };

export const SANDBOXES = ['none', 'seatbelt'];
const PROVIDERS: Record<string, SandboxProvider> = { none, seatbelt };
// The provider of a configured name; throws on a name it does not know.
export const sandbox = (name: string) => {
  const found = SANDBOXES.includes(name) ? PROVIDERS[name] : undefined;
  if (!found) throw new Error(`usage: --sandbox must be one of ${SANDBOXES.join(', ')}`);
  return found;
};
