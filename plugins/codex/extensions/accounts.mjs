import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { help } from "../core/help.mjs";
import { stateFolder } from "../core/state.mjs";
import { parseExtensionProvider } from "./manifest.mjs";
import { escapeLines, runExtensionProvider } from "./run.mjs";
const USAGE = "usage: node accounts.mjs <read | check | pick | wrap> <extension id>/<provider> <JSON>";
const SUBCOMMANDS = ["read", "check", "pick", "wrap"];
const READ_MS = 13e3;
const PICK_MS = 1e4;
async function runAccounts(sub, name, input) {
  const ref = parseExtensionProvider(name);
  if (!ref) throw new Error(`${name} is no <extension id>/<provider>`);
  const res = await runExtensionProvider(join(stateFolder(process.env), "extensions"), ref.id, ref.provider, "accounts", [sub, input], { timeoutMs: sub === "read" || sub === "check" ? READ_MS : PICK_MS });
  if (!("output" in res)) throw new Error(`${name} ${sub} refused`);
  const out = res.output;
  const asked = JSON.parse(input);
  if (sub === "read") {
    if (out["agent"] !== asked.agent || out["state"] === "read" && out["accounts"].some((a) => a.agent !== asked.agent)) throw new Error(`${name} read ${asked.agent} answered for another agent`);
    return { ...out, reader: name };
  }
  if (sub === "check") return { provider: name, ...out };
  if (sub === "pick") {
    const picked = out["account"];
    if (picked && !(asked.usage?.accounts ?? []).some((a) => a.id === picked.id)) throw new Error(`${name} picked account ${picked.id}, which its reading does not hold`);
  }
  return out;
}
const SELF = fileURLToPath(import.meta.url);
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [sub, name, input, ...rest] = process.argv.slice(2);
  if (!SUBCOMMANDS.includes(sub ?? "") || name === void 0 || input === void 0 || rest.length) {
    console.error(USAGE);
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(await runAccounts(sub, name, input)));
  } catch (e) {
    console.error(escapeLines(e.message).replaceAll("\n", "; "));
    process.exit(1);
  }
}
export {
  PICK_MS,
  READ_MS,
  runAccounts
};
