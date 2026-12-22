import type { IssueProvider } from '@cedarloom/contracts/tracker';
import { named, questionReadOf } from '@cedarloom/providers/tracker/question-read';
// The authenticated account of the Azure DevOps issue provider and its permission on a project, over the organization's REST API.
type Identity = { displayName?: string; uniqueName?: string; id?: string } | null;
type Get = <T>(url: string) => T;

type Target = { base: string; project: string };

// The login, viewerPermission and questionRead of the issue provider; get reads a URL as JSON, targetOf names the organization and project of a repo.
export const azureViewer = (get: Get, targetOf: (repo: string) => Target, identityLogin: (id?: Identity) => string | null, issues: () => IssueProvider) => {
  const login = (repo?: string) => azureLogin(get, process.env['AZURE_DEVOPS_ORG_URL'] ? targetOf(repo ?? '').base : repo?.includes('/') ? targetOf(repo).base : undefined);
  return { login, viewerPermission: (repo: string) => azureViewerPermission(get, targetOf(repo), login(repo), identityLogin), questionRead: ((repo, n, label) => questionReadOf(issues())(repo, n, label)) satisfies IssueProvider['questionRead'] };
};

// The account's sign-in name: the connection data of an organization names the authenticated user, else the profile does.
const azureLogin = (get: Get, base: string | undefined): string => named(azureAccount(get, base), 'Azure DevOps');
function azureAccount(get: Get, base: string | undefined): string {
  if (base === undefined) {
    const p = get<{ emailAddress?: string; publicAlias?: string; id?: string }>('https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1');
    return p.emailAddress || p.publicAlias || p.id || '';
  }
  const { authenticatedUser: u } = get<{ authenticatedUser?: { id?: string; providerDisplayName?: string; properties?: { Account?: { $value?: string } } } }>(`${base}/_apis/connectionData`);
  return u?.properties?.Account?.$value || u?.providerDisplayName || u?.id || '';
}

// ADMIN for an admin of one of the project's teams, WRITE for a member of one, else READ: work items have no repository level of their own.
function azureViewerPermission(get: Get, { base, project }: Target, login: string, identityLogin: (id?: Identity) => string | null): string {
  const root = `${base}/_apis/projects/${encodeURIComponent(project)}/teams`;
  let found = 'READ';
  for (const team of get<{ value?: { id: string }[] }>(`${root}?api-version=7.1`).value ?? []) {
    for (const m of get<{ value?: { identity?: Identity; isTeamAdmin?: boolean }[] }>(`${root}/${encodeURIComponent(team.id)}/members?api-version=7.1`).value ?? []) {
      if (identityLogin(m.identity)?.toLowerCase() !== login.toLowerCase()) continue;
      if (m.isTeamAdmin) return 'ADMIN';
      found = 'WRITE';
    }
  }
  return found;
}
