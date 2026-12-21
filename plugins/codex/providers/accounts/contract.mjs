import { program } from "../../core/git.mjs";
import { cswap } from "./cswap.mjs";
import { signedIn } from "./signed-in.mjs";
const ACCOUNTS_PROVIDERS = ["cswap", "signed-in"];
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
const accountsProvider = (name) => PROVIDERS[name];
function pickAccountsProvider(agent, configured, path) {
  const chosen = configured && Object.hasOwn(configured, agent) ? configured[agent] : void 0;
  if (chosen !== void 0) return chosen;
  if (agent === "claude" && program("cswap", path)) return "cswap";
  return "signed-in";
}
function pickAccount(agent, usage, configured, options, path) {
  if (!usage) return null;
  return accountsProvider(pickAccountsProvider(agent, configured, path)).pick?.(usage, options) ?? null;
}
export {
  ACCOUNTS_PROVIDERS,
  AGENT_ACCOUNTS_PROVIDERS,
  accountsProvider,
  pickAccount,
  pickAccountsProvider
};
