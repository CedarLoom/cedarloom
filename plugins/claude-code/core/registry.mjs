import { createRequire } from "node:module";
import { isExtensionProvider } from "../extensions/manifest.mjs";
import { ACCOUNTS_PROVIDERS } from "../providers/accounts/contract.mjs";
import { AGENTS } from "../providers/agent/contract.mjs";
import { ISSUE_PROVIDERS } from "../providers/tracker/contract.mjs";
import { githubIssues } from "../providers/tracker/github/issues.mjs";
import { azureLinks, azureRepository } from "../providers/tracker/azure/repository.mjs";
import { REPOSITORY_PROVIDERS } from "../providers/tracker/contract.mjs";
import { forgejoLinks, forgejoRepository, giteaLinks, giteaRepository } from "../providers/tracker/gitea/repository.mjs";
import { budget, ghProgram, github, githubLinks } from "../providers/tracker/github/repository.mjs";
import { glabProgram, gitlab, gitlabLinks } from "../providers/tracker/gitlab/repository.mjs";
import { SANDBOXES } from "../providers/sandbox/contract.mjs";
import { command } from "../providers/session/run.mjs";
import { PROVIDERS } from "../providers/session/contract.mjs";
const STATUSES = { repository: REPOSITORY_PROVIDERS, issues: ISSUE_PROVIDERS };
const HOSTED = Object.keys(STATUSES);
const NAMES = { session: PROVIDERS, agent: AGENTS, accounts: ACCOUNTS_PROVIDERS, sandbox: SANDBOXES, repository: Object.keys(REPOSITORY_PROVIDERS), issues: Object.keys(ISSUE_PROVIDERS) };
const names = (capability) => NAMES[capability];
const refusal = (capability, name) => typeof name === "string" && (NAMES[capability].includes(name) || capability === "session" && isExtensionProvider(name)) ? null : `${capability}: must be one of ${NAMES[capability].join(", ")}${capability === "session" ? " or <extension id>/<provider>" : ""}`;
const status = (capability, name) => {
  const found = Object.hasOwn(STATUSES[capability], name) ? STATUSES[capability][name] : void 0;
  if (!found) throw new Error(refusal(capability, name) ?? `${capability}: ${name} is unknown`);
  return found;
};
const supportsEvent = (capability, name, event) => Object.hasOwn(STATUSES[capability], name) && STATUSES[capability][name].supportedEvents.includes(event);
const unguarded = (providers) => {
  const open = HOSTED.filter((c) => !status(c, providers[c]).guarded).map((c) => `the ${c} provider ${providers[c]}`);
  return open.length ? `no worker starts: the guard does not cover ${open.join(" or ")}` : null;
};
const LOOKUP = { session: command };
const provider = (capability, name) => LOOKUP[capability](name);
const load = createRequire(import.meta.url);
const lazyIssues = (file, key) => (run) => load(file)[key](run);
const CLI_REPOSITORY_PROVIDERS = /* @__PURE__ */ new Set(["github", "gitlab"]);
const HOSTS = {
  repository: {
    github: (run = budget) => github(run),
    gitlab: (run = budget) => gitlab(run.of?.("glab") ?? run),
    gitea: (run) => giteaRepository(run),
    forgejo: (run) => forgejoRepository(run),
    azure: (run) => azureRepository(run)
  },
  issues: {
    github: (run = budget) => githubIssues(run),
    linear: lazyIssues("../providers/tracker/linear/issues.mjs", "linearIssues"),
    jira: lazyIssues("../providers/tracker/jira/issues.mjs", "jiraIssues"),
    gitlab: lazyIssues("../providers/tracker/gitlab/issues.mjs", "gitlabIssues"),
    gitea: lazyIssues("../providers/tracker/gitea/issues.mjs", "giteaIssues"),
    forgejo: lazyIssues("../providers/tracker/gitea/issues.mjs", "forgejoIssues"),
    azure: lazyIssues("../providers/tracker/azure/issues.mjs", "azureIssues")
  }
};
const LINKS = { github: githubLinks, gitlab: gitlabLinks, gitea: giteaLinks, forgejo: forgejoLinks, azure: azureLinks };
const PROGRAMS = { github: ghProgram, gitlab: glabProgram, gitea: () => process.execPath, forgejo: () => process.execPath, azure: () => process.execPath };
const made = (capability, makers, name, run) => {
  status(capability, name);
  const maker = Object.hasOwn(makers, name) ? makers[name] : void 0;
  if (!maker) throw new Error(`${capability}: ${name} has no provider`);
  return maker(run);
};
const links = (name) => {
  status("repository", name);
  const found = Object.hasOwn(LINKS, name) ? LINKS[name] : void 0;
  if (!found) throw new Error(`repository: ${name} has no links`);
  return found;
};
const hostProgram = (capability, name) => {
  status(capability, name);
  return Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name]() : void 0;
};
const originMatch = (url) => {
  for (const name of names("repository")) if (name !== "github") {
    const l = links(name);
    const repo2 = l.parseRepository(url);
    if (repo2) return { repo: repo2, links: l };
  }
  const repo = githubLinks.parseRepository(url);
  return repo ? { repo, links: githubLinks } : void 0;
};
const originRepository = (url) => originMatch(url)?.repo;
const REPO_NAME = /^(?!.*\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$/;
const TRACKER_KEY = new RegExp(`^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|${REPO_NAME.source.slice(1, -1)})$`);
const hosted = (names2, run) => {
  const repoRun = typeof run === "function" ? CLI_REPOSITORY_PROVIDERS.has(names2.repository) ? run : void 0 : run?.repository;
  const issueRun = typeof run === "function" ? names2.issues === "github" ? run : void 0 : run?.issues;
  return {
    repository: made("repository", HOSTS.repository, names2.repository, repoRun),
    issues: made("issues", HOSTS.issues, names2.issues, issueRun)
  };
};
import { budget as budget2, calls, onRateLimit, runner, standalone } from "../providers/tracker/github/repository.mjs";
export {
  HOSTED,
  REPO_NAME,
  TRACKER_KEY,
  budget2 as budget,
  calls,
  hostProgram,
  hosted,
  links,
  names,
  onRateLimit,
  originMatch,
  originRepository,
  provider,
  refusal,
  runner,
  standalone,
  status,
  supportsEvent,
  unguarded
};
