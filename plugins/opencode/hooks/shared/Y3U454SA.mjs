// node_modules/@cedarloom/shared/src/state.mjs
import { closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
var stateFolder = (env = process.env) => {
  const own = env["CEDARLOOM_STATE_DIR"];
  if (own && isAbsolute(own)) return resolve(own);
  const set = env["XDG_STATE_HOME"];
  return join(set && isAbsolute(set) ? set : join(env["HOME"] || homedir(), ".local", "state"), "cedarloom");
};
var configHome = (env = process.env) => env["XDG_CONFIG_HOME"] && isAbsolute(env["XDG_CONFIG_HOME"]) ? env["XDG_CONFIG_HOME"] : join(env["HOME"] || homedir(), ".config");
var userFolder = (env = process.env) => join(configHome(env), "cedarloom");
var ownerFiles = (env = process.env) => [join(userFolder(env), "cedarloom.json"), ...["overrides.json", "caps.json", "unsandboxed.json", "host.json", "retries.json", "watch-removed.json"].map((name) => join(stateFolder(env), "watcher", name))];
var ownerFolders = (env = process.env) => [join(userFolder(env), "flows"), join(stateFolder(env), "extensions"), join(stateFolder(env), "compile-cache"), join(userFolder(env), "rules"), join(userFolder(env), "scorers")];

export {
  stateFolder,
  configHome,
  userFolder,
  ownerFiles,
  ownerFolders
};
