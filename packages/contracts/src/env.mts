// The variables each host's command line tool reads, which its repository and issue providers share.
import { REPOSITORY_VARS } from '@cedarloom/shared/child';
import type { ProviderEnv } from './names.mts';

// gh's variables, which GitHub's repository and issue providers share: it reads its token from GH_ENTERPRISE_TOKEN for a GitHub
// Enterprise Server host, from GH_TOKEN for github.com and *.ghe.com (https://cli.github.com/manual/gh_help_environment).
export const GH_ENV: ProviderEnv = {
  token: (host) => (!host || /^(github\.com|[^:]+\.ghe\.com)(:\d+)?$/i.test(host) ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN'),
  host: 'GH_HOST',
  config: ['GH_CONFIG_DIR'],
  repo: [REPOSITORY_VARS.gh],
};

// GitLab's variables, by the names its CLI reads too: one token for any host, plus GITLAB_SUBFOLDER for subpath instances (https://docs.gitlab.com/cli/). config: the login of the CLI, which a worker may run.
export const GL_ENV: ProviderEnv = { token: () => 'GITLAB_TOKEN', host: 'GITLAB_HOST', extra: ['GITLAB_SUBFOLDER'], config: ['GLAB_CONFIG_DIR'], repo: [REPOSITORY_VARS.glab] };
export const GITEA_ENV: ProviderEnv = { token: () => 'GITEA_TOKEN', host: 'GITEA_HOST', config: [], repo: [] };
export const FORGEJO_ENV: ProviderEnv = { token: () => 'FORGEJO_TOKEN', host: 'FORGEJO_HOST', config: [], repo: [] };
export const AZURE_ENV: ProviderEnv = { token: () => 'AZURE_DEVOPS_EXT_PAT', host: 'AZURE_DEVOPS_ORG_URL', config: ['AZURE_CONFIG_DIR'], repo: [] };
export const LINEAR_ENV: ProviderEnv = { token: () => 'LINEAR_API_KEY', host: 'LINEAR_HOST', config: [], repo: [] };
export const JIRA_ENV: ProviderEnv = { token: () => 'JIRA_API_TOKEN', host: 'JIRA_URL', extra: ['JIRA_EMAIL'], config: [], repo: [] };
