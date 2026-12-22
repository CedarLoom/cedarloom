import { execFileSync } from "node:child_process";
import { executable } from "../../core/git.mjs";
import { watcherEnv } from "../../core/policy.mjs";
import { failure } from "./url.mjs";
const desktop = {
  name: "desktop",
  send: async (text, _userFile, log) => {
    const mac = process.platform === "darwin";
    const file = executable(mac ? "osascript" : "notify-send");
    if (!file) return;
    const args = mac ? ["-e", "on run argv", "-e", 'display notification (item 1 of argv) with title "CedarLoom"', "-e", "end run", text] : ["CedarLoom", text];
    try {
      execFileSync(file, args, { encoding: "utf8", env: watcherEnv(), stdio: ["ignore", "pipe", "pipe"], timeout: 12e4, killSignal: "SIGKILL", windowsHide: true });
    } catch (e) {
      log(`desktop notification not shown: ${failure(e)}`, "warn");
    }
  }
};
export {
  desktop
};
