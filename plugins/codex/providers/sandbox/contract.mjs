import { docker, podman } from "./container.mjs";
import { none } from "./none.mjs";
import { srt } from "./srt.mjs";
const NETWORK = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const SANDBOXES = ["none", "srt", "podman", "docker"];
const PROVIDERS = { none, srt, podman, docker };
const CONTAINER_SANDBOXES = SANDBOXES.filter((name) => PROVIDERS[name]?.engine);
const sandbox = (name) => {
  const found = SANDBOXES.includes(name) ? PROVIDERS[name] : void 0;
  if (!found) throw new Error(`usage: --sandbox must be one of ${SANDBOXES.join(", ")}`);
  return found;
};
export {
  CONTAINER_SANDBOXES,
  NETWORK,
  SANDBOXES,
  sandbox
};
