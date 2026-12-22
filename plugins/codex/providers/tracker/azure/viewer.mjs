import { named, questionReadOf } from "../question-read.mjs";
const azureViewer = (get, targetOf, identityLogin, issues) => {
  const login = (repo) => azureLogin(get, process.env["AZURE_DEVOPS_ORG_URL"] ? targetOf(repo ?? "").base : repo?.includes("/") ? targetOf(repo).base : void 0);
  return { login, viewerPermission: (repo) => azureViewerPermission(get, targetOf(repo), login(repo), identityLogin), questionRead: ((repo, n, label) => questionReadOf(issues())(repo, n, label)) };
};
const azureLogin = (get, base) => named(azureAccount(get, base), "Azure DevOps");
function azureAccount(get, base) {
  if (base === void 0) {
    const p = get("https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1");
    return p.emailAddress || p.publicAlias || p.id || "";
  }
  const { authenticatedUser: u } = get(`${base}/_apis/connectionData`);
  return u?.properties?.Account?.$value || u?.providerDisplayName || u?.id || "";
}
function azureViewerPermission(get, { base, project }, login, identityLogin) {
  const root = `${base}/_apis/projects/${encodeURIComponent(project)}/teams`;
  let found = "READ";
  for (const team of get(`${root}?api-version=7.1`).value ?? []) {
    for (const m of get(`${root}/${encodeURIComponent(team.id)}/members?api-version=7.1`).value ?? []) {
      if (identityLogin(m.identity)?.toLowerCase() !== login.toLowerCase()) continue;
      if (m.isTeamAdmin) return "ADMIN";
      found = "WRITE";
    }
  }
  return found;
}
export {
  azureViewer
};
