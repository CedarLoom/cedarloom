const PROVIDERS = ["plain", "terminal", "orca"];
const CAPABILITY_KEYS = ["permissionMode", "plugins", "worktreesBesideClone", "terminalCommand", "needsYou", "limit", "link", "account"];
const OPTIONAL_CAPABILITY_KEYS = ["worktree", "read"];
function parseCapabilities(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("capabilities printed no JSON object");
  const obj = raw;
  for (const key of [...CAPABILITY_KEYS, ...OPTIONAL_CAPABILITY_KEYS]) {
    if (typeof obj[key] !== "boolean" && !(obj[key] === void 0 && OPTIONAL_CAPABILITY_KEYS.includes(key))) throw new Error(`capabilities: ${key} must be true or false`);
  }
  return Object.fromEntries([...CAPABILITY_KEYS, ...OPTIONAL_CAPABILITY_KEYS].map((key) => [key, obj[key] === true]));
}
export {
  PROVIDERS,
  parseCapabilities
};
