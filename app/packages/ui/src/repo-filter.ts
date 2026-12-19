import { Owner, RepoName, SCOPE_MAX } from '@cedarloom/core';

/** The organizations and repositories the views show; an empty list keeps every one. */
export interface Scope {
  orgs: string[];
  repos: string[];
}

/** The scope as the URL carries it: each list comma-separated, absent when empty. */
export interface ScopeSearch {
  org?: string | undefined;
  repo?: string | undefined;
}

/** A filter option with the items of the current view it keeps, null where the view counts none. */
export interface Option {
  value: string;
  count: number | null;
}

/**
 * What the current view offers the filter: the references of its items, which count them, null for an item without a
 * repository, or null where it counts none, and the repositories it names besides.
 */
export interface Offer {
  refs: readonly (string | null)[] | null;
  names: readonly string[];
}

/** The repository of a reference such as `owner/repo#12`, or the owner alone when it names no repository. */
const repoOf = (ref: string): string => ref.split('#')[0] ?? '';

/** The organization of a reference. */
export const ownerOf = (ref: string): string => ref.split('/')[0] ?? '';

/** Whether a filter is on. */
export const isActive = ({ orgs, repos }: Scope): boolean => orgs.length > 0 || repos.length > 0;

// Whether `names` hold `name`, without case, as GitHub names owners and repositories.
const holds = (names: readonly string[], name: string): boolean =>
  names.some((one) => one.toLowerCase() === name.toLowerCase());

/**
 * Whether the scope keeps an item of `ref`: its organization is chosen and its repository is chosen, in any case; a
 * reference to an organization alone passes the repository list, and an item without a repository, null, only an empty
 * scope.
 */
export const inScope = ({ orgs, repos }: Scope, ref: string | null): boolean => {
  if (ref === null) return !isActive({ orgs, repos });
  const repo = repoOf(ref);
  return (
    (orgs.length === 0 || holds(orgs, ownerOf(repo))) &&
    (repos.length === 0 || holds(repos, repo) || !repo.includes('/'))
  );
};

// The first valid, distinct names of a comma-separated list that the measures take; the router parses a lone number as one.
const listOf = (value: unknown, valid: (name: string) => boolean): string[] =>
  typeof value === 'string' || typeof value === 'number'
    ? [...new Set(String(value).split(','))].filter(valid).slice(0, SCOPE_MAX)
    : [];

/** The scope of the URL's search, without the names that are no GitHub owner or repository and the repositories outside its organizations. */
export const scopeOf = (search: Record<string, unknown>): Scope =>
  withOrgs(
    { orgs: [], repos: listOf(search['repo'], (name) => RepoName.safeParse(name).success) },
    listOf(search['org'], (name) => Owner.safeParse(name).success),
  );

/** The URL's search of a scope. */
export const searchOf = ({ orgs, repos }: Scope): ScopeSearch => ({
  org: orgs.length === 0 ? undefined : orgs.join(','),
  repo: repos.length === 0 ? undefined : repos.join(','),
});

/** The scope with `orgs` chosen: the chosen repositories outside them drop out. */
export const withOrgs = (scope: Scope, orgs: string[]): Scope => ({
  orgs,
  repos: scope.repos.filter((repo) => orgs.length === 0 || orgs.includes(ownerOf(repo))),
});

// Each value once, sorted, with its count; a named or chosen value the items lack counts 0, so it stays to choose or
// remove, and every count is null without items to count.
const optionsOf = (counts: Map<string, number> | null, values: Iterable<string>): Option[] =>
  [...new Set([...(counts?.keys() ?? []), ...values])]
    .toSorted()
    .map((value) => ({ value, count: counts === null ? null : (counts.get(value) ?? 0) }));

// How many of `repos` each value of `key` has.
const countsOf = (repos: readonly string[], key: (repo: string) => string): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const repo of repos) counts.set(key(repo), (counts.get(key(repo)) ?? 0) + 1);
  return counts;
};

// How many of `refs` name no repository.
const unknownOf = (refs: readonly (string | null)[] | null): number => refs?.filter((ref) => ref === null).length ?? 0;

/** How many items without a repository a filter that is on hides. */
export const hiddenOf = (scope: Scope, refs: readonly (string | null)[]): number =>
  isActive(scope) ? unknownOf(refs) : 0;

/**
 * The organizations and repositories to choose from: those of the current view's items, `refs`, which count them, and
 * of the repositories it `names`; the repositories only of the chosen organizations. Without a filter, the items without
 * a repository count under the unknown one.
 */
export const optionsFor = (
  { refs, names }: Offer,
  scope: Scope,
): { orgs: Option[]; repos: Option[]; unknown: number } => {
  const repos =
    refs?.flatMap((ref) => (ref === null ? [] : [repoOf(ref)])).filter((repo) => repo.includes('/')) ?? null;
  const chosen = (repo: string): boolean => scope.orgs.length === 0 || scope.orgs.includes(ownerOf(repo));
  const counts = (key: (repo: string) => string, kept: (repo: string) => boolean) =>
    repos === null ? null : countsOf(repos.filter(kept), key);
  return {
    orgs: optionsOf(
      counts(ownerOf, () => true),
      [...names.map(ownerOf), ...scope.orgs],
    ),
    repos: optionsOf(
      counts((repo) => repo, chosen),
      [...names.filter(chosen), ...scope.repos],
    ),
    unknown: isActive(scope) ? 0 : unknownOf(refs),
  };
};

/**
 * The scope as the server's measures take it, where an item of any named repository or owner counts: the chosen
 * repositories, which lie in the chosen organizations, else those organizations.
 */
export const measureQuery = ({ orgs, repos }: Scope): { repo?: string[]; owner?: string[] } => {
  if (repos.length > 0) return { repo: repos };
  return orgs.length > 0 ? { owner: orgs } : {};
};

/** The choice in the open filter panel before it applies: whole organizations, or repositories, as a scope. */
export const draftOf = ({ orgs, repos }: Scope): Scope => (repos.length > 0 ? { orgs: [], repos } : { orgs, repos });

/** Whether the draft keeps the repository `repo`. */
export const picked = (draft: Scope, repo: string): boolean =>
  draft.orgs.includes(ownerOf(repo)) || draft.repos.includes(repo);

/** The draft with the whole organization `org` added, or removed with its repositories once it is whole. */
export const toggleOrg = (draft: Scope, org: string): Scope => {
  const repos = draft.repos.filter((repo) => ownerOf(repo) !== org);
  return draft.orgs.includes(org)
    ? { orgs: draft.orgs.filter((one) => one !== org), repos }
    : { orgs: [...draft.orgs, org], repos };
};

/**
 * The draft with `repo` added or removed among the `known` repositories: removed from a whole organization, the rest of
 * its known repositories stay; added as the last of its organization's known repositories, the organization becomes whole.
 */
export const toggleRepo = (draft: Scope, repo: string, known: readonly string[]): Scope => {
  const org = ownerOf(repo);
  const siblings = known.filter((one) => ownerOf(one) === org);
  if (draft.orgs.includes(org)) {
    return {
      orgs: draft.orgs.filter((one) => one !== org),
      repos: [...draft.repos, ...siblings.filter((one) => one !== repo)],
    };
  }
  if (draft.repos.includes(repo)) return { ...draft, repos: draft.repos.filter((one) => one !== repo) };
  const repos = [...draft.repos, repo];
  return siblings.every((one) => repos.includes(one)) ? toggleOrg(draft, org) : { ...draft, repos };
};

/**
 * The scope a draft applies: whole organizations alone, repositories alone, or both as the repositories of the `known`
 * ones, since a scope's repositories narrow its organizations.
 */
export const appliedOf = ({ orgs, repos }: Scope, known: readonly string[]): Scope =>
  orgs.length === 0 || repos.length === 0
    ? { orgs, repos }
    : { orgs: [], repos: [...repos, ...known.filter((repo) => orgs.includes(ownerOf(repo)))] };
