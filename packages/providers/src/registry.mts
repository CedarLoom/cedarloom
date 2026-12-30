// The provider registry (docs/decisions/0009-providers-by-capability.md): the core's one lookup of a provider by its capability and
// name (names.mts).
import { createRequire } from 'node:module';
import type { IssueProvider, RepositoryLinks, RepositoryProvider, Run } from '@cedarloom/contracts/tracker';
import { githubIssues } from './tracker/github/issues.mts';
import { budget, ghProgram, github, githubLinks } from './tracker/github/repository.mts';
import { command } from './session/run.mts';
import { executable } from '@cedarloom/shared/git';
export { lackedRights, refusedTokens, rightsText } from './tracker/rights.mts';
export type { Picture } from './tracker/pictures.mts';
import { HOSTED, originOf, status, type Hosted } from '@cedarloom/contracts/names';
import { azureConfig, giteaBase, githubHost, gitlabBase, linearHost } from '@cedarloom/contracts/origins';
import { AFTER_LIMIT, hostPauses } from './tracker/pauses.mts';

// Why the watcher starts no worker with these providers: one the guard does not cover, null when each is guarded.
export const unguarded = (providers: Record<Hosted, string>) => {
  const open = HOSTED.filter((c) => !status(c, providers[c]).guarded).map((c) => `the ${c} provider ${providers[c]}`);
  return open.length ? `no worker starts: the guard does not cover ${open.join(' or ')}` : null;
};

// The provider of capability by its name: a session provider's program and leading arguments. Throws on a name the capability does
// not know.
const LOOKUP = { session: command };
export const provider = (capability: keyof typeof LOOKUP, name: string) => LOOKUP[capability](name);

// The repository and issue providers by name, each made over a runner of its tool. Every forge but GitHub loads on first use, so a
// command or hook on GitHub parses no other forge's code.
const load = createRequire(import.meta.url);
const azure = {
  issues: () => load('@cedarloom/tracker-azure/issues') as typeof import('@cedarloom/tracker-azure/issues'),
  repository: () => load('@cedarloom/tracker-azure/repository') as typeof import('@cedarloom/tracker-azure/repository'),
};
const gitea = {
  issues: () => load('@cedarloom/tracker-gitea/issues') as typeof import('@cedarloom/tracker-gitea/issues'),
  repository: () => load('@cedarloom/tracker-gitea/repository') as typeof import('@cedarloom/tracker-gitea/repository'),
};
const gitlab = {
  issues: () => load('@cedarloom/tracker-gitlab/issues') as typeof import('@cedarloom/tracker-gitlab/issues'),
  repository: () => load('@cedarloom/tracker-gitlab/repository') as typeof import('@cedarloom/tracker-gitlab/repository'),
};
const jira = () => load('@cedarloom/tracker-jira/issues') as typeof import('@cedarloom/tracker-jira/issues');
const linear = () => load('@cedarloom/tracker-linear/issues') as typeof import('@cedarloom/tracker-linear/issues');
const CLI_REPOSITORY_PROVIDERS = new Set(['github', 'gitlab']);
const HOSTS: { repository: Record<string, (run?: Run) => RepositoryProvider>; issues: Record<string, (run?: Run) => IssueProvider> } = {
  repository: {
    github: (run = budget) => github(run),
    gitlab: (run = budget) => gitlab.repository().gitlab(run.of?.('glab') ?? run),
    gitea: (run) => gitea.repository().giteaRepository(run),
    forgejo: (run) => gitea.repository().forgejoRepository(run),
    azure: (run) => azure.repository().azureRepository(run),
  },
  issues: {
    github: (run = budget) => githubIssues(run),
    linear: (run) => linear().linearIssues(run),
    jira: (run) => jira().jiraIssues(run),
    gitlab: (run) => gitlab.issues().gitlabIssues(run),
    gitea: (run) => gitea.issues().giteaIssues(run),
    forgejo: (run) => gitea.issues().forgejoIssues(run),
    azure: (run) => azure.issues().azureIssues(run),
  },
};
const LINKS: Record<string, () => RepositoryLinks> = {
  github: () => githubLinks, gitlab: () => gitlab.repository().gitlabLinks, gitea: () => gitea.repository().giteaLinks, forgejo: () => gitea.repository().forgejoLinks, azure: () => azure.repository().azureLinks,
};
const PROGRAMS: Record<string, () => string | undefined> = { github: ghProgram, gitlab: () => executable('glab'), gitea: () => process.execPath, forgejo: () => process.execPath, azure: () => process.execPath };
const made = <P,>(capability: Hosted, makers: Record<string, (run?: Run) => P>, name: string, run?: Run) => {
  status(capability, name);
  const maker = Object.hasOwn(makers, name) ? makers[name] : undefined;
  if (!maker) throw new Error(`${capability}: ${name} has no provider`);
  return maker(run);
};
// The links of a repository provider by its name (RepositoryLinks, packages/contracts/src/tracker.mts). Throws on a name the capability does not know.
export const links = (name: string): RepositoryLinks => {
  status('repository', name);
  const found = Object.hasOwn(LINKS, name) ? LINKS[name] : undefined;
  if (!found) throw new Error(`repository: ${name} has no links`);
  return found();
};
// The address of the Jira site JIRA_URL names; null without the variable, or where it names Atlassian's gateway, which serves no page.
export const jiraSite = (): string | null => {
  if (!process.env['JIRA_URL']) return null;
  const { base, gateway } = jira().config();
  return gateway ? null : new URL(base).href.replace(/\/+$/, '');
};
// The host the calls of a repository or issue provider go to, as its URL names it.
const HOST_OF: Record<string, () => string> = {
  github: githubHost, gitlab: () => gitlabBase().url.host, gitea: () => giteaBase('gitea').url.host, forgejo: () => giteaBase('forgejo').url.host, azure: () => azureConfig().host,
  jira: () => new URL(jira().config().base).host, linear: () => new URL(`https://${linearHost()}`).host,
};
const called = (name: string, host: string) => (name === 'github' ? 'GitHub' : host);
// Why no call goes to the host of the provider name now, as `GitHub calls paused after a rate limit`; null while calls go out.
export const pausedAt = (name: string): string | null => {
  const host = HOST_OF[name]!(), pause = hostPauses.get(host);
  return pause && Date.now() < pause.until ? `${called(name, host)} calls paused ${pause.why ?? AFTER_LIMIT}` : null;
};
// Holds the calls of this process to the host of the provider name until at (epoch ms), to keep its budget: the host as a line names it, null
// where they are held as long already.
export const holdHost = (name: string, at: number): string | null => {
  const host = HOST_OF[name]!(), line = called(name, host);
  if (at <= (hostPauses.get(host)?.until ?? 0)) return null;
  hostPauses.set(host, { until: at, why: `to keep the ${line} budget` });
  return line;
};
// The CLI program of a repository or issue provider by its name, undefined where it is in no absolute folder of PATH.
export const hostProgram = (capability: Hosted, name: string): string | undefined => {
  status(capability, name);
  return Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name]!() : undefined;
};
// The repository and provider links an origin URL names on any registered repository provider's host, by the forges' URL rules alone
// (originOf): only the forge that matches loads.
export const originMatch = (url: string): { repo: string; links: RepositoryLinks } | undefined => {
  const found = originOf(url);
  return found && { repo: found.repo, links: links(found.provider) };
};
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
// The repository provider names picks over its own runner, each of whose calls ends after ms.
export const repositoryWithin = (names: Record<Hosted, string>, ms: number): RepositoryProvider => {
  const within = (run: Run): Run => Object.assign((args: string[], input?: string) => run(args, input, ms), run.of ? { of: (tool: string) => within(run.of!(tool)) } : {});
  const own = CLI_REPOSITORY_PROVIDERS.has(names.repository) ? budget : (load('./tracker/http.mts') as typeof import('./tracker/http.mts')).httpRunner();
  return hosted(names, { repository: within(own) }).repository;
};
// The pictures of a ticket's text as files for its worker (tracker/pictures.mts), whose code loads on first use too.
export const loadPictures: typeof import('./tracker/pictures.mts').loadPictures = (...args) => (load('./tracker/pictures.mts') as typeof import('./tracker/pictures.mts')).loadPictures(...args);
// A text as the watcher posts it on an issue of the issue provider name: on GitLab without a line it runs as a quick action (inert), as
// its merge request texts are; the same text again gives no other.
export const postedText = (name: string, text: string) => (name === 'gitlab' ? gitlab.repository().inert(text) : text);
// hosted for what the watcher posts itself: each body and comment the issue provider sends goes through postedText. A command sends its
// text as given, after the guard's check (tracker/issue.mts checkSentText).
export const posting = (names: Record<Hosted, string>, run?: Run | Partial<Record<Hosted, Run>>) => {
  const { repository, issues } = hosted(names, run);
  const text = (given: string) => postedText(names.issues, given);
  return {
    repository,
    issues: {
      ...issues,
      create: (repo, title, labels, body) => issues.create(repo, title, labels, text(body)),
      edit: (repo, n, change) => { issues.edit(repo, n, change.body === undefined ? change : { ...change, body: text(change.body) }); },
      comment: (repo, n, body) => issues.comment(repo, n, text(body)),
      close: (repo, n, how) => { issues.close(repo, n, how.comment === undefined ? how : { ...how, comment: text(how.comment) }); },
    } satisfies IssueProvider,
  };
};
// The hosted providers' runners: budget, the watcher's API budget that every hosted provider call of its process goes
// through, held while its host is paused (pausedAt); calls, its calls this poll by kind; onRateLimit, where its rate
// limit lines go; runner, a custom runner of the provider's CLI; aheadRunner, one of gh whose reads can go out several at once; standalone, the runner of a script run on its own.
export { aheadRunner, budget, calls, onRateLimit, runner, standalone } from './tracker/github/repository.mts';
// Where the lines on issue histories not read to their end go.
export { onHistoryCut } from './tracker/text-history.mts';
