import { join } from "node:path";
import { isNotifyProviders } from "../core/config.mjs";
import { stateFolder } from "../core/state.mjs";
import { userNotify } from "../providers/notify/url.mjs";
import { parseExtensionProvider } from "./manifest.mjs";
import { escapeLines, runExtensionProvider } from "./run.mjs";
const WHAT = "extension notification";
const extensionNotify = {
  name: "extensions",
  send: async (text, userFile, log) => {
    const names = userNotify(userFile, "providers", WHAT, log);
    if (names === void 0) return;
    if (!isNotifyProviders(names)) {
      log(`${WHAT} not sent: notify.providers is no list of <extension id>/<provider>, as the config needs`, "warn");
      return;
    }
    const store = join(stateFolder(process.env), "extensions");
    for (const name of names) {
      const { id, provider } = parseExtensionProvider(name);
      try {
        const res = await runExtensionProvider(store, id, provider, "notify", ["send", JSON.stringify({ title: "CedarLoom", body: text })]);
        if ("output" in res && res.output["sent"] === false) log(`${name} notification not sent: ${escapeLines(String(res.output["reason"])).replaceAll("\n", "; ")}`, "warn");
      } catch (e) {
        log(`${name} notification not sent: ${escapeLines(e.message).replaceAll("\n", "; ")}`, "warn");
      }
    }
  }
};
export {
  extensionNotify
};
