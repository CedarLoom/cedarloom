// The provider registry (docs/decisions/0009-providers-by-capability.md): the core's one lookup of a provider by its capability and
// name. Each capability's folder in providers/ owns its list of names.
import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { AGENTS } from '../providers/agent/contract.mts';
import { ISSUE_PROVIDERS, type IssueProvider } from '../providers/issues/contract.mts';
import { githubIssues } from '../providers/issues/github.mts';
import { REPOSITORY_PROVIDERS, type RepositoryLinks, type RepositoryProvider, type Run } from '../providers/repository/contract.mts';
import { forgejoLinks, giteaLinks } from '../providers/repository/gitea.mts';
import { budget, ghProgram, github, githubLinks } from '../providers/repository/github.mts';
import { SANDBOXES } from '../providers/sandbox/contract.mts';
import { command, PROVIDERS } from '../providers/session/run.mts';

// A repository or issue provider's status: experimental, untested against a live account; guarded, the guard refuses its owner
// steps (merges, releases, token reads, removals and owner labels), without which the watcher starts no worker on it.
export type ProviderStatus = { experimental: boolean; guarded: boolean };
// The variables of a repository or issue provider's CLI (docs/providers/sandbox.md#inside-the-sandbox): token, the one a sandboxed
// worker's token for it goes into, for the host its host variable names (undefined: its default host); host, that variable, which
// the watcher's service carries and a sandboxed worker keeps; config, the ones that point the CLI at its login, which the service
// carries and a sandboxed worker never gets; repo, the ones that point it at another repository than the one named, which the
// watcher's children never get. None holds a secret.
export type ProviderEnv = { token: (host: string | undefined) => string; host: string; config: string[]; repo: string[] };
// A repository or issue provider as its capability's folder lists it.
export type HostedProvider = ProviderStatus & { env: ProviderEnv };
const STATUSES = { repository: REPOSITORY_PROVIDERS, issues: ISSUE_PROVIDERS };
export type Hosted = keyof typeof STATUSES;
export const HOSTED = Object.keys(STATUSES) as Hosted[];

const NAMES = { session: PROVIDERS, agent: AGENTS as readonly string[], sandbox: SANDBOXES, repository: Object.keys(REPOSITORY_PROVIDERS), issues: Object.keys(ISSUE_PROVIDERS) };
type Capability = keyof typeof NAMES;
// The names a capability takes.
export const names = (capability: Capability) => NAMES[capability];

// Why a config refuses a provider name of capability, null when it takes it. A session provider may also be the absolute path of a
// command of your own: its file is not checked here, as it may come and go.
export const refusal = (capability: Capability, name: unknown) =>
  typeof name === 'string' && (NAMES[capability].includes(name) || (capability === 'session' && isAbsolute(name))) ? null
    : `${capability}: must be one of ${NAMES[capability].join(', ')}${capability === 'session' ? ' or the absolute path of a session provider command' : ''}`;

// The status of a repository or issue provider by its name; throws on a name the capability does not know.
export const status = (capability: Hosted, name: string): ProviderStatus => {
  const found = Object.hasOwn(STATUSES[capability], name) ? STATUSES[capability][name] : undefined;
  if (!found) throw new Error(refusal(capability, name) ?? `${capability}: ${name} is unknown`);
  return found;
};

// Why the watcher starts no worker with these providers: one the guard does not cover, null when each is guarded.
export const unguarded = (providers: Record<Hosted, string>) => {
  const open = HOSTED.filter((c) => !status(c, providers[c]).guarded).map((c) => `the ${c} provider ${providers[c]}`);
  return open.length ? `no worker starts: the guard does not cover ${open.join(' or ')}` : null;
};

// The provider of capability by its name: a session provider's program and leading arguments. Throws on a name the capability does
// not know, and on a session provider path that is no file.
const LOOKUP = { session: command };
export const provider = (capability: keyof typeof LOOKUP, name: string) => LOOKUP[capability](name);

// The repository and issue providers by name, each made over a runner of its tool. Experimental providers load lazily on demand
// so commands and hooks on the default GitHub provider do not parse and strip every optional provider module at startup.
const load = createRequire(import.meta.url);
const lazyIssues = (file: string, key: string) => (run?: Run): IssueProvider =>
  (load(file) as Record<string, (run?: Run) => IssueProvider>)[key]!(run);
const lazyRepository = (file: string, key: string) => (run?: Run): RepositoryProvider =>
  (load(file) as Record<string, (run?: Run) => RepositoryProvider>)[key]!(run);
const HOSTS: { repository: Record<string, (run?: Run) => RepositoryProvider>; issues: Record<string, (run?: Run) => IssueProvider> } = {
  repository: {
    github: (run = budget) => github(run),
    gitea: lazyRepository('../providers/repository/gitea.mts', 'giteaRepository'),
    forgejo: lazyRepository('../providers/repository/gitea.mts', 'forgejoRepository'),
  },
  issues: {
    github: (run = budget) => githubIssues(run),
    linear: lazyIssues('../providers/issues/linear.mts', 'linearIssues'),
    jira: lazyIssues('../providers/issues/jira.mts', 'jiraIssues'),
    gitlab: lazyIssues('../providers/issues/gitlab.mts', 'gitlabIssues'),
    gitea: lazyIssues('../providers/issues/gitea.mts', 'giteaIssues'),
    forgejo: lazyIssues('../providers/issues/gitea.mts', 'forgejoIssues'),
    azure: lazyIssues('../providers/issues/azure.mts', 'azureIssues'),
  },
};
const LINKS: Record<string, RepositoryLinks> = { github: githubLinks, gitea: giteaLinks, forgejo: forgejoLinks };
const PROGRAMS: Record<string, () => string | undefined> = { github: ghProgram, gitea: () => process.execPath, forgejo: () => process.execPath };
const made = <P,>(capability: Hosted, makers: Record<string, (run?: Run) => P>, name: string, run?: Run) => {
  status(capability, name);
  const make = Object.hasOwn(makers, name) ? makers[name] : undefined;
  if (!make) throw new Error(`${capability}: ${name} has no provider`);
  return make(run);
};
// The links of a repository provider by its name (no API call). Throws on a name the capability does not know.
export const links = (name: string): RepositoryLinks => {
  status('repository', name);
  const found = Object.hasOwn(LINKS, name) ? LINKS[name] : undefined;
  if (!found) throw new Error(`repository: ${name} has no links`);
  return found;
};
// The CLI program of a repository or issue provider by its name, undefined where it is in no absolute folder of PATH.
export const hostProgram = (capability: Hosted, name: string): string | undefined => {
  status(capability, name);
  return Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name]!() : undefined;
};
// The repository and provider links an origin URL names on any registered repository provider's host. Non-GitHub providers run first
// because GitHub's dotless SSH alias rule would otherwise claim another host's remote.
export const originMatch = (url: string): { repo: string; links: RepositoryLinks } | undefined => {
  for (const name of names('repository')) if (name !== 'github') { const l = links(name); const repo = l.parseRepository(url); if (repo) return { repo, links: l }; }
  const repo = githubLinks.parseRepository(url);
  return repo ? { repo, links: githubLinks } : undefined;
};
export const originRepository = (url: string): string | undefined => originMatch(url)?.repo;
// The repository and issue providers names picks, as a repository's config gives them, over run: by default each provider's own
// runner (the watcher's API budget for GitHub, HTTP for non-GitHub providers). A bare Run function is forwarded only to GitHub
// capabilities so gh CLI runners never reach HTTP providers; pass { repository?, issues? } to inject a custom runner for any provider.
// Throws on a name the capability does not know.
export const hosted = (names: Record<Hosted, string>, run?: Run | Partial<Record<Hosted, Run>>) => {
  const repoRun = typeof run === 'function' ? (names.repository === 'github' ? run : undefined) : run?.repository;
  const issueRun = typeof run === 'function' ? (names.issues === 'github' ? run : undefined) : run?.issues;
  return {
    repository: made('repository', HOSTS.repository, names.repository, repoRun),
    issues: made('issues', HOSTS.issues, names.issues, issueRun),
  };
};
// The hosted providers' runners and names: budget, the watcher's API budget that every hosted provider call of its process goes
// through, paused while a rate limit or a short budget holds calls; calls, its calls this poll by kind; onRateLimit, where its rate
// limit lines go; REPO_NAME, the repository name they take (owner/repo); runner, a custom runner of the provider's CLI; standalone,
// the runner of a script run on its own.
export { budget, calls, onRateLimit, REPO_NAME, runner, standalone } from '../providers/repository/github.mts';
