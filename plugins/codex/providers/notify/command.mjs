import { execFile } from "node:child_process";
import { isNotifyCommand } from "../../core/config.mjs";
import { watcherEnv } from "../../core/policy.mjs";
import { userNotify } from "./url.mjs";
const WHAT = "command notification";
const command = {
  name: "command",
  send: async (text, userFile, log) => {
    const argv = userNotify(userFile, "command", WHAT, log);
    if (argv === void 0) return;
    if (!isNotifyCommand(argv)) {
      log(`${WHAT} not sent: notify.command is no list with the absolute path of the program first, as the config needs`, "warn");
      return;
    }
    const [file, ...args] = argv;
    await new Promise((done) => {
      const child = execFile(file, args, { env: watcherEnv(), timeout: 3e4, killSignal: "SIGKILL", windowsHide: true }, (e) => {
        if (e) {
          const { code, killed, signal } = e;
          log(`${WHAT} not sent: ${killed ? "no exit within 30 seconds" : typeof code === "number" ? `exit ${code}` : signal ? `signal ${signal}` : String(code ?? "not started")}`, "warn");
        }
        done();
      });
      child.stdin?.on("error", () => {
      });
      child.stdin?.end(`${JSON.stringify({ title: "CedarLoom", body: text })}
`);
    });
  }
};
export {
  command
};
