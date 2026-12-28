// The sandbox providers' registry: the implementation of each name of contract.mts, and what the watcher reaches of the built-in
// sandboxes besides it: the dev container sandbox's script, the lockfiles and config files it reads and the image repository of a
// workspace, and srt's sandbox of a flow step.
import { docker, podman } from './container.mts';
import { SANDBOXES, type SandboxProvider } from '@cedarloom/contracts/sandbox';
import { none } from './none.mts';
import { srt } from './srt.mts';

export { DEV_CONFIGS } from './container.mts';
export { imageRepository, LOCKFILES, SCRIPT as DEVCONTAINER_SCRIPT } from './devcontainer.mts';
export { srt, srtStep } from './srt.mts';

const PROVIDERS: Record<string, SandboxProvider> = { none, srt, podman, docker };
// Whether box runs a worker of an agent with these host facts: a container one an agent with container facts, srt one that takes
// worker settings, as the others start a sandbox of their own or are untested inside it.
export const runsAgent = (box: SandboxProvider, host: { container: unknown; workerSettings: boolean }) => (box.engine ? host.container !== null : host.workerSettings);
// The provider of a configured name; throws on a name it does not know.
export const sandbox = (name: string) => {
  const found = SANDBOXES.includes(name) ? PROVIDERS[name] : undefined;
  if (!found) throw new Error(`usage: --sandbox must be one of ${SANDBOXES.join(', ')}`);
  return found;
};
