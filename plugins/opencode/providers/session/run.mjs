import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateFolder } from "../../core/state.mjs";
import { parseExtensionProvider } from "../../extensions/manifest.mjs";
import { escapeLines, runExtensionProvider, safeJson } from "../../extensions/run.mjs";
import { escaped } from "../../core/policy.mjs";
import { parseCapabilities, PROVIDERS } from "./contract.mjs";
const SELF = fileURLToPath(import.meta.url);
function command(provider) {
  if (PROVIDERS.includes(provider)) return [process.execPath, [fileURLToPath(new URL(`${provider}.mjs`, import.meta.url))]];
  if (parseExtensionProvider(provider)) return [process.execPath, [SELF, provider]];
  throw new Error(`the session provider ${escaped(provider)} is none of ${PROVIDERS.join(", ")} and no <extension id>/<provider>`);
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
async function runMain() {
  const [provider, ...args] = process.argv.slice(2);
  try {
    if (!provider || !args.length) throw new Error("usage: node run.mjs <provider> <subcommand> [arguments]");
    if (PROVIDERS.includes(provider)) {
      const [file, lead] = command(provider);
      const run = spawnSync(file, [...lead, ...args], { stdio: "inherit", windowsHide: true });
      if (run.error) throw run.error;
      return run.status ?? 2;
    }
    const ext = parseExtensionProvider(provider);
    if (!ext) throw new Error(`the session provider ${escaped(provider)} is none of ${PROVIDERS.join(", ")} and no <extension id>/<provider>`);
    const store = join(stateFolder(process.env), "extensions");
    const res = await runExtensionProvider(store, ext.id, ext.provider, "session", args);
    if (res.status === 3) {
      process.stderr.write(`${res.stderr}
`);
      return 3;
    }
    const output = res.status === 0 && args[0] === "capabilities" ? parseCapabilities(res.output) : res.output;
    process.stdout.write(`${safeJson(output)}
`);
    return res.status;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    process.stderr.write(`${escapeLines(msg)}
`);
    return 2;
  }
}
if (isMain()) {
  process.exitCode = await runMain();
}
export {
  command
};
