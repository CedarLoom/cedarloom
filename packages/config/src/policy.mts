// The built-in sensitive paths of the watcher's merge (docs/watcher/follow-ups.md#sensitive-paths), and what the watcher and the providers
// share about branches, rate limits and each provider's variables.
import { ISSUE_PROVIDERS, REPOSITORY_PROVIDERS } from '../providers/tracker/contract.mts';
import { OWNER_KIND_NAMES, OWNER_KINDS } from './owner-paths.mts';
import type { ProviderEnv } from './names.mts';

export { childEnv, escaped, OWN, printableJson, settings, sh, watcherEnv } from './child.mts';

// The built-in owner-only paths of core/owner-paths.mts, every kind together, and the config's sensitivePaths add to them and cannot shorten them. Text agents only read, such as AGENTS.md, CLAUDE.md or docs/agents, and Dependabot's update settings merge on green.
export const OWNER_ONLY: string[] = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].paths);
// The paths that define a repository's CI checks: a pull request that changes them could make its own checks pass, so no check result
// takes one past the owner (watch.mts mergeHold); so do the dev container files, at any depth, which CI may build its checks in.
export const CHECK_DEFINITIONS: string[] = ['.github/workflows', '.github/actions', '.gitlab-ci.yml', '.gitlab', '.gitea/workflows', '.gitea/actions', '.forgejo/workflows', '.forgejo/actions', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.azuredevops'];
export const CHECK_DEFINITION_NAMES: string[] = ['.devcontainer', '.devcontainer.json'];
// The names of core/owner-paths.mts, every kind together: a path with one as a segment is the owner's at any depth.
export const OWNER_ONLY_NAMES: string[] = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].names);

// A plain branch name, safe as one argument and in a brief: no leading -, no .., not HEAD.
export const BRANCH = /^(?!-)(?!.*\.\.)(?!HEAD$)[A-Za-z0-9._/-]+$/;

// gh's wording for GitHub's rate limits: HTTP 429, or a 403 that names a primary or secondary limit. A permission 403 is no rate limit, and a looser match would catch a label or title.
export const RATE_LIMIT = /API rate limit (already )?exceeded|secondary rate limit|was submitted too quickly|HTTP 429/i;

// The variables of each repository and issue provider's CLI by provider name (names.mts ProviderEnv).
export const PROVIDER_ENV: Record<string, ProviderEnv> = Object.fromEntries([...Object.entries(REPOSITORY_PROVIDERS), ...Object.entries(ISSUE_PROVIDERS)].map(([name, p]) => [name, p.env]));
// Sets key to value as the newest entry of map, dropping the oldest above 500.
// shortcut: a bound by count, about 4 entries per handled pull request in the watcher's maps; prune by pull request if its memory grows.
export const keep = <K, V>(map: Map<K, V>, key: K, value: V): V => {
  map.delete(key);
  map.set(key, value);
  for (const old of map.keys()) { if (map.size <= 500) break; map.delete(old); }
  return value;
};
