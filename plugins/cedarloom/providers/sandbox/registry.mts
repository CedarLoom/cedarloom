// The sandbox providers' registry for the watcher: what it reaches of the built-in sandboxes besides contract.mts: the dev container
// sandbox's script, the lockfiles and config files it reads and the image repository of a workspace, and srt's sandbox of a flow step.
export { DEV_CONFIGS } from './container.mts';
export { imageRepository, LOCKFILES, SCRIPT as DEVCONTAINER_SCRIPT } from './devcontainer.mts';
export { srt, srtStep } from './srt.mts';
