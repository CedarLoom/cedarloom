// The provider registry (docs/decisions/0009-providers-by-capability.md): the core's one lookup of a provider by its capability and
// name. Each capability's contract in providers/ owns its list of names.
import { createRequire } from 'node:module';
import { isExtensionProvider } from '../extensions/manifest.mts';
import { ACCOUNTS_PROVIDERS } from '../providers/accounts/contract.mts';
import { AGENTS } from '../providers/agent/contract.mts';
import { ISSUE_PROVIDERS, type IssueProvider } from '../providers/tracker/contract.mts';
import { githubIssues } from '../providers/tracker/github/issues.mts';
import { azureLinks, azureRepository } from '../providers/tracker/azure/repository.mts';
import { REPOSITORY_PROVIDERS, type RepositoryLinks, type RepositoryProvider, type Run } from '../providers/tracker/contract.mts';
import { forgejoLinks, forgejoRepository, giteaLinks, giteaRepository } from '../providers/tracker/gitea/repository.mts';
import { budget, ghProgram, github, githubLinks } from '../providers/tracker/github/repository.mts';
import { glabProgram, gitlab, gitlabLinks } from '../providers/tracker/gitlab/repository.mts';
import { SANDBOXES } from '../providers/sandbox/contract.mts';
import { command } from '../providers/session/run.mts';
import type { TriggerEvent } from './trigger-events.mts';
import { PROVIDERS } from '../providers/session/contract.mts';

// A repository or issue provider's status: experimental, untested against a live account; guarded, the guard refuses its owner
// steps (merges, releases, token reads, removals and owner labels), without which the watcher starts no worker on it.
export type ProviderStatus = { experimental: boolean; guarded: boolean };
// The variables of a repository or issue provider's CLI (docs/providers/sandbox.md#inside-the-sandbox): token, the one a sandboxed
// worker's token for it goes into, for the host its host variable names (undefined: its default host); host, that variable, which
// the watcher's service carries and a sandboxed worker keeps; extra, additional non-secret variables (such as GITLAB_SUBFOLDER and
// JIRA_EMAIL) carried and kept alongside host; config, the ones that point the CLI at its login, which the service
// carries and a sandboxed worker never gets; repo, the ones that point it at another repository than the one named, which the
// watcher's children never get. None holds a secret.
export type ProviderEnv = { token: (host: string | undefined) => string; host: string; extra?: string[]; config: string[]; repo: string[] };
// How a provider supports a row of the provider matrix (docs/providers/matrix.md) it does not support natively: emulated, by other
// means of its host (note: how); host, its host lacks it (note: why); unbuilt, its host has it and the provider does not use it yet;
// none, the row does not apply to it. source: the host's documentation that shows it; issue: the issue that tracks the gap.
export type Support = { level: 'emulated' | 'host' | 'unbuilt' | 'none'; note: string; source?: string; issue?: number };
// A repository or issue provider as its capability's folder lists it, with the trigger events of the catalog (core/trigger-events.mts)
// it reports, and each matrix row (an operation, an event it leaves out or a feature) it does not support natively.
export type HostedProvider<Row extends string = string> = ProviderStatus & { env: ProviderEnv; supportedEvents: readonly TriggerEvent[]; support: Partial<Record<Row, Support>> };
const STATUSES = { repository: REPOSITORY_PROVIDERS, issues: ISSUE_PROVIDERS };
export type Hosted = keyof typeof STATUSES;
export const HOSTED = Object.keys(STATUSES) as Hosted[];

const NAMES = { session: PROVIDERS, agent: AGENTS as readonly string[], accounts: ACCOUNTS_PROVIDERS as readonly string[], sandbox: SANDBOXES, repository: Object.keys(REPOSITORY_PROVIDERS), issues: Object.keys(ISSUE_PROVIDERS) };
type Capability = keyof typeof NAMES;
// The names a capability takes.
export const names = (capability: Capability) => NAMES[capability];

// Why a config refuses a provider name of capability, null when it takes it. A session provider may also name <extension id>/<provider>,
// a provider declared by an approved extension; the extension store is verified where the provider runs.
export const refusal = (capability: Capability, name: unknown) =>
  typeof name === 'string' && (NAMES[capability].includes(name) || (capability === 'session' && isExtensionProvider(name))) ? null
    : `${capability}: must be one of ${NAMES[capability].join(', ')}${capability === 'session' ? ' or <extension id>/<provider>' : ''}`;

// The status of a repository or issue provider by its name; throws on a name the capability does not know.
export const status = (capability: Hosted, name: string): ProviderStatus => {
  const found = Object.hasOwn(STATUSES[capability], name) ? STATUSES[capability][name] : undefined;
  if (!found) throw new Error(refusal(capability, name) ?? `${capability}: ${name} is unknown`);
  return found;
};

// Whether the provider of capability by its name reports event: false for a name or event it does not know or declare.
export const supportsEvent = (capability: Hosted, name: string, event: string) =>
  Object.hasOwn(STATUSES[capability], name) && (STATUSES[capability][name]!.supportedEvents as readonly string[]).includes(event);

// Why the watcher starts no worker with these providers: one the guard does not cover, null when each is guarded.
export const unguarded = (providers: Record<Hosted, string>) => {
  const open = HOSTED.filter((c) => !status(c, providers[c]).guarded).map((c) => `the ${c} provider ${providers[c]}`);
  return open.length ? `no worker starts: the guard does not cover ${open.join(' or ')}` : null;
};

// The provider of capability by its name: a session provider's program and leading arguments. Throws on a name the capability does
// not know.
const LOOKUP = { session: command };
export const provider = (capability: keyof typeof LOOKUP, name: string) => LOOKUP[capability](name);

// The repository and issue providers by name, each made over a runner of its tool. Experimental issue providers load lazily on demand
// so commands and hooks on the default GitHub provider do not parse and strip every optional issue provider module at startup.
const load = createRequire(import.meta.url);
const lazyIssues = (file: string, key: string) => (run?: Run): IssueProvider =>
  (load(file) as Record<string, (run?: Run) => IssueProvider>)[key]!(run);
const CLI_REPOSITORY_PROVIDERS = new Set(['github', 'gitlab']);
const HOSTS: { repository: Record<string, (run?: Run) => RepositoryProvider>; issues: Record<string, (run?: Run) => IssueProvider> } = {
  repository: {
    github: (run = budget) => github(run),
    gitlab: (run = budget) => gitlab(run.of?.('glab') ?? run),
    gitea: (run) => giteaRepository(run),
    forgejo: (run) => forgejoRepository(run),
    azure: (run) => azureRepository(run),
  },
  issues: {
    github: (run = budget) => githubIssues(run),
    linear: lazyIssues('../providers/tracker/linear/issues.mts', 'linearIssues'),
    jira: lazyIssues('../providers/tracker/jira/issues.mts', 'jiraIssues'),
    gitlab: lazyIssues('../providers/tracker/gitlab/issues.mts', 'gitlabIssues'),
    gitea: lazyIssues('../providers/tracker/gitea/issues.mts', 'giteaIssues'),
    forgejo: lazyIssues('../providers/tracker/gitea/issues.mts', 'forgejoIssues'),
    azure: lazyIssues('../providers/tracker/azure/issues.mts', 'azureIssues'),
  },
};
const LINKS: Record<string, RepositoryLinks> = { github: githubLinks, gitlab: gitlabLinks, gitea: giteaLinks, forgejo: forgejoLinks, azure: azureLinks };
const PROGRAMS: Record<string, () => string | undefined> = { github: ghProgram, gitlab: glabProgram, gitea: () => process.execPath, forgejo: () => process.execPath, azure: () => process.execPath };
const made = <P,>(capability: Hosted, makers: Record<string, (run?: Run) => P>, name: string, run?: Run) => {
  status(capability, name);
  const maker = Object.hasOwn(makers, name) ? makers[name] : undefined;
  if (!maker) throw new Error(`${capability}: ${name} has no provider`);
  return maker(run);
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
// A repository name as owner/repo (or org/project/repo for Azure DevOps Services): letters, digits, _, - and . per segment,
// no . or .. in any segment, no leading - or . on the first segment, and no trailing .git.
export const REPO_NAME = /^(?!.*\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$/;
// A key of an outside tracker in providers.issueMap: a team or project key, as Linear's ENG or Jira's PROJ, or a tracker path as a repository.
export const TRACKER_KEY = new RegExp(`^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|${REPO_NAME.source.slice(1, -1)})$`);
// The repository and issue providers names picks, as a repository's config gives them, over run: by default each provider's own
// runner (the watcher's API budget for GitHub, run.of(tool) for other CLI repository providers, HTTP for non-GitHub HTTP providers).
// A bare Run function is forwarded only to CLI repository providers (github, gitlab) and GitHub issues so CLI runners never reach
// HTTP providers; pass { repository?, issues? } to inject a custom runner for any provider. Throws on a name the capability does not know.
export const hosted = (names: Record<Hosted, string>, run?: Run | Partial<Record<Hosted, Run>>) => {
  const repoRun = typeof run === 'function' ? (CLI_REPOSITORY_PROVIDERS.has(names.repository) ? run : undefined) : run?.repository;
  const issueRun = typeof run === 'function' ? (names.issues === 'github' ? run : undefined) : run?.issues;
  return {
    repository: made('repository', HOSTS.repository, names.repository, repoRun),
    issues: made('issues', HOSTS.issues, names.issues, issueRun),
  };
};
// The hosted providers' runners: budget, the watcher's API budget that every hosted provider call of its process goes
// through, paused while a rate limit or a short budget holds calls; calls, its calls this poll by kind; onRateLimit, where its rate
// limit lines go; runner, a custom runner of the provider's CLI; standalone, the runner of a script run on its own.
export { budget, calls, onRateLimit, runner, standalone } from '../providers/tracker/github/repository.mts';
