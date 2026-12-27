// Which of the rights CedarLoom needs a Gitea or Forgejo token lacks (docs/providers/index.md#gitea-and-forgejo).
import type { Hosted } from '@cedarloom/contracts/names';
import { type GiteaFlavor, giteaVars } from '@cedarloom/contracts/origins';
import type { Run } from '@cedarloom/contracts/tracker';
import { httpRunner } from '@cedarloom/providers/tracker/http';
import { giteaHttp, repoPath } from './api.mts';

// Whether the host answered a request, and the right it refused it for. A host that is down or takes no such login throws.
type Asked = { answered: boolean; right?: string };

// A right to write is asked for by an empty POST to a repository no host holds, as - is a reserved name: with the right it gets a 404 or
// 422, so it changes nothing. repo: a repository the token works on, whose owner decides whether an organization's teams are read; null for none.
export function tokenRights(flavor: GiteaFlavor, capability: Hosted, repo: string | null, run: Run = httpRunner()): { token: string; lacks: string[] } {
  const http = giteaHttp(run, flavor);
  const ask = (method: 'GET' | 'POST', path: string): Asked => {
    try { http.send(method, path, method === 'POST' ? { body: {} } : {}); return { answered: true }; } catch (e) {
      const { right, status } = e as { right?: string; status?: unknown };
      if (right !== undefined) return { answered: false, right };
      if (typeof status !== 'number' || status === 401 || status === 429 || status >= 500) throw e;
      return { answered: false };
    }
  };
  const asked = [ask('GET', '/user'), ask('POST', '/repos/-/-/issues')];
  if (capability === 'repository') {
    asked.push(ask('POST', '/repos/-/-/branches'));
    // A repository that is a user's has no teams (HTTP 405).
    if (repo !== null && ask('GET', `/repos/${repoPath(repo)}/teams`).answered) asked.push(ask('GET', `/orgs/${repoPath(repo).split('/')[0]}/teams?limit=1`));
  }
  return { token: giteaVars(flavor).tokenVar, lacks: asked.flatMap((a) => a.right ?? []) };
}
