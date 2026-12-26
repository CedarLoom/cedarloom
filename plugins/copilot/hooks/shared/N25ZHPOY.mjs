import {
  PLUGIN
} from "./M6JZVRGM.mjs";

// node_modules/@cedarloom/config/src/hook-config.mjs
import { join } from "node:path";
var RULES = join(PLUGIN, "instructions/global.md");
async function hookConfig(hook, project = ".", env = process.env, quiet = false, lock) {
  let reason;
  let config;
  try {
    config = await import("./N6S7YCQK.mjs");
    const settings = config.hookSettings(project, env, lock);
    if (settings.error === void 0) return { config, settings };
    reason = settings.error;
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  const warning = `cedarloom: the ${hook} hook could not load its config: ${reason.split("\n")[0]}`;
  if (!quiet) process.stderr.write(`${warning}
`);
  return { warning, notice: `CedarLoom: the ${hook} hook could not load its config and ran on its defaults; its warning names the error.`, config };
}

export {
  RULES,
  hookConfig
};
