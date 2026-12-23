const ASSOCIATED = ["MEMBER", "COLLABORATOR"];
const USERNAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/;
const EMAIL = /^[A-Za-z0-9_][A-Za-z0-9_+-]*(?:\.[A-Za-z0-9_+-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
const MAX_LOGIN_LENGTH = 256;
const validLogin = (login) => typeof login === "string" && login.length <= MAX_LOGIN_LENGTH && (USERNAME.test(login) || EMAIL.test(login));
const writers = (permission) => {
  const known = /* @__PURE__ */ new Map();
  return (login) => {
    if (!validLogin(login)) return false;
    const cached = known.get(login);
    if (cached !== void 0) return cached;
    const writes = ["admin", "write"].includes(permission(login));
    known.set(login, writes);
    return writes;
  };
};
const authorLogin = (login) => (login ?? "").replace(/^app\/(.+)$/i, "$1[bot]").toLowerCase();
const trusts = (policy, writes) => {
  const trusted = new Set((policy.trustedAuthors ?? []).map(authorLogin).filter(Boolean));
  return (p) => {
    const author = authorLogin(p.author);
    return p.association === "OWNER" || author !== "" && trusted.has(author) || ASSOCIATED.includes(p.association) && writes(p.author ?? void 0);
  };
};
export {
  authorLogin,
  trusts,
  validLogin,
  writers
};
