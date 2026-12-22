import { program } from "../../core/git.mjs";
import { cswap } from "./cswap.mjs";
import { extensionAccounts } from "./extension.mjs";
import { signedIn } from "./signed-in.mjs";
const ACCOUNTS_PROVIDERS = ["cswap", "signed-in"];
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const AGENT_ACCOUNTS_PROVIDERS = {
  claude: ["cswap", "signed-in"],
  codex: ["signed-in"],
  antigravity: ["signed-in"],
  opencode: ["signed-in"]
};
const PROVIDERS = {
  cswap,
  "signed-in": signedIn
};
function accountsProvider(name) {
  if (Object.hasOwn(PROVIDERS, name)) return PROVIDERS[name];
  if (name.includes("/")) return extensionAccounts(name);
  throw new Error(`no accounts provider ${name}`);
}
function pickAccountsProvider(agent, configured, path) {
  const chosen = configured && Object.hasOwn(configured, agent) ? configured[agent] : void 0;
  if (chosen !== void 0) return chosen;
  if (agent === "claude" && program("cswap", path)) return "cswap";
  return "signed-in";
}
function pickAccount(agent, usage, configured, options, path) {
  if (!usage) return null;
  const name = pickAccountsProvider(agent, configured, path);
  const picked = accountsProvider(name).pick?.(usage, options);
  return picked ? { ...picked, provider: name } : null;
}
export {
  ACCOUNTS_PROVIDERS,
  ACCOUNT_ID,
  AGENT_ACCOUNTS_PROVIDERS,
  accountsProvider,
  pickAccount,
  pickAccountsProvider
};
