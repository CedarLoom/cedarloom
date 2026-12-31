import {
  httpClient,
  httpError,
  httpRunner,
  keep,
  lackedRights,
  rightsText
} from "./U2JT7N2M.mjs";
import "./3WGFYQCQ.mjs";
import {
  GITEA_PART,
  giteaBase,
  giteaVars
} from "./XJBSLQNR.mjs";
import "./ZYOAPLXK.mjs";
import "./GWAHV7Q7.mjs";

// node_modules/@cedarloom/tracker-gitea/src/api.mjs
function repoPath(repo) {
  const parts = repo.split("/");
  if (parts.length !== 2 || !GITEA_PART.test(parts[0] ?? "") || !GITEA_PART.test(parts[1] ?? "")) {
    throw new Error(`Invalid Gitea/Forgejo repository: ${repo}`);
  }
  return `${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
}
var giteaAccess = (flavor) => () => {
  const token = process.env[giteaVars(flavor).tokenVar];
  return { api: `${giteaBase(flavor).base}/api/v1`, headers: token ? { Authorization: `token ${token}` } : {} };
};
var REQUIRED = /required scope\(s\)(?:, required=|: )\[([^\]]+)\]/;
var refused = /* @__PURE__ */ new WeakMap();
var giteaHttp = (run, flavor, options = {}) => {
  const known = refused.get(run) ?? /* @__PURE__ */ new Map();
  refused.set(run, known);
  return httpClient(run, giteaAccess(flavor), { ...options, around: (call, request) => {
    const before = known.get(request);
    if (before) throw before;
    try {
      return call();
    } catch (e) {
      const { status, message } = e;
      const right = status === 403 ? REQUIRED.exec(message)?.[1] : void 0;
      if (right === void 0) throw e;
      const token = giteaVars(flavor).tokenVar, lacked = lackedRights.get(flavor) ?? { token, rights: /* @__PURE__ */ new Set() };
      lacked.rights.add(right);
      lackedRights.set(flavor, lacked);
      throw keep(known, request, Object.assign(httpError(403, rightsText(token, [right])), { right }));
    }
  } });
};

// node_modules/@cedarloom/tracker-gitea/src/rights.mjs
function tokenRights(flavor, capability, repo, run = httpRunner()) {
  const http = giteaHttp(run, flavor);
  const ask = (method, path) => {
    try {
      http.send(method, path, method === "POST" ? { body: {} } : {});
      return { answered: true };
    } catch (e) {
      const { right, status } = e;
      if (right !== void 0) return { answered: false, right };
      if (typeof status !== "number" || status === 401 || status === 429 || status >= 500) throw e;
      return { answered: false };
    }
  };
  const asked = [ask("GET", "/user"), ask("POST", "/repos/-/-/issues")];
  if (capability === "repository") {
    asked.push(ask("POST", "/repos/-/-/branches"));
    if (repo !== null && ask("GET", `/repos/${repoPath(repo)}/teams`).answered) asked.push(ask("GET", `/orgs/${repoPath(repo).split("/")[0]}/teams?limit=1`));
  }
  return { token: giteaVars(flavor).tokenVar, lacks: asked.flatMap((a) => a.right ?? []) };
}
export {
  tokenRights
};
