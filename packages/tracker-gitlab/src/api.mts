// The client the GitLab issue and repository providers share: GitLab's REST API v4 and its GraphQL API below the base URL GITLAB_HOST
// names, as the account of GITLAB_TOKEN.
import { gitlabBase } from '@cedarloom/contracts/origins';
import type { Run } from '@cedarloom/contracts/tracker';
import { type EtagCache, httpClient } from '@cedarloom/providers/tracker/http';

export const gitlabAccess = () => {
  const { base } = gitlabBase();
  const token = process.env['GITLAB_TOKEN'];
  const headers: Record<string, string> = token ? { 'PRIVATE-TOKEN': token } : {};
  return { base, api: `${base}/api/v4`, headers };
};

// A GraphQL answer has the status 200 with errors too, so the caller reads them.
type GraphqlAnswer<T> = { data?: T | null; errors?: { message: string; extensions?: { fieldName?: string } }[] };

export const gitlabHttp = (run: Run, etags: EtagCache) => {
  const http = httpClient(run, gitlabAccess, { etags });
  return { ...http, graphql: <T,>(query: string, variables: Record<string, unknown>) => http.send<GraphqlAnswer<T>>('POST', `${gitlabAccess().base}/api/graphql`, { body: { query, variables } }).data };
};
