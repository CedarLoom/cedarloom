// node_modules/@cedarloom/guard/src/locked.mjs
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
var PROBE = "cedarloom-probe";
var PLACES = ["XDG_CONFIG_HOME", "XDG_STATE_HOME", "CEDARLOOM_STATE_DIR"];
function sessionEnv(fd) {
  const own = { ...process.env }, home = userInfo().homedir;
  const places = { XDG_CONFIG_HOME: join(home, ".config"), XDG_STATE_HOME: join(home, ".local", "state"), CEDARLOOM_STATE_DIR: "", ...Object.fromEntries(PLACES.flatMap((name) => own[name] ? [[name, own[name]]] : [])) };
  const session = Object.fromEntries(readFileSync(fd, "utf8").split("\0").filter((line) => line.indexOf("=") > 0).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  for (const name of Object.keys(own)) delete process.env[name];
  Object.assign(process.env, session, places);
  return { ...process.env, HOME: home };
}

export {
  PROBE,
  PLACES,
  sessionEnv
};
