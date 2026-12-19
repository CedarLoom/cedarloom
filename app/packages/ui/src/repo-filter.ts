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

/** Whether `names` hold `name`, without case, as GitHub names owners and repositories. */
export const holds = (names: readonly string[], name: string): boolean =>
  names.some((one) => one.toLowerCase() === name.toLowerCase());

/** The chosen organizations that no chosen repository narrows: those kept whole. */
export const wholeOrgs = ({ orgs, repos }: Scope): string[] => orgs.filter((org) => !holds(repos.map(ownerOf), org));

/**
 * Whether the scope keeps an item of `ref`, in any case: its repository is chosen, or its organization is chosen and no
 * chosen repository narrows it; a reference to an organization alone passes when that organization is chosen or none
 * is, and an item without a repository, null, only an empty scope.
 */
export const inScope = (scope: Scope, ref: string | null): boolean => {
  if (ref === null) return !isActive(scope);
  if (!isActive(scope)) return true;
  const repo = repoOf(ref);
  if (!repo.includes('/')) return scope.orgs.length === 0 || holds(scope.orgs, repo);
  return holds(scope.repos, repo) || holds(wholeOrgs(scope), ownerOf(repo));
};

// The first valid, distinct names of a comma-separated list that the measures take; the router parses a lone number as one.
const listOf = (value: unknown, valid: (name: string) => boolean): string[] =>
  typeof value === 'string' || typeof value === 'number'
    ? [...new Set(String(value).split(','))].filter(valid).slice(0, SCOPE_MAX)
    : [];

/** The scope of the URL's search, without the names that are no GitHub owner or repository. */
export const scopeOf = (search: Record<string, unknown>): Scope => ({
  orgs: listOf(search['org'], (name) => Owner.safeParse(name).success),
  repos: listOf(search['repo'], (name) => RepoName.safeParse(name).success),
});

/** The URL's search of a scope. */
export const searchOf = ({ orgs, repos }: Scope): ScopeSearch => ({
  org: orgs.length === 0 ? undefined : orgs.join(','),
  repo: repos.length === 0 ? undefined : repos.join(','),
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
 * The organizations and repositories to choose from: those of the current view's items, `refs`, which count them, of
 * the repositories it `names`, and of the scope, so a chosen one stays to remove. Without a filter, the items without a
 * repository count under the unknown one.
 */
export const optionsFor = (
  { refs, names }: Offer,
  scope: Scope,
): { orgs: Option[]; repos: Option[]; unknown: number } => {
  const repos =
    refs?.flatMap((ref) => (ref === null ? [] : [repoOf(ref)])).filter((repo) => repo.includes('/')) ?? null;
  const counts = (key: (repo: string) => string) => (repos === null ? null : countsOf(repos, key));
  return {
    orgs: optionsOf(counts(ownerOf), [...names, ...scope.repos].map(ownerOf).concat(scope.orgs)),
    repos: optionsOf(
      counts((repo) => repo),
      [...names, ...scope.repos],
    ),
    unknown: isActive(scope) ? 0 : unknownOf(refs),
  };
};

/**
 * The scope as the server's measures take it, where an item of any named repository or owner counts: the chosen
 * repositories and the organizations kept whole.
 */
export const measureQuery = (scope: Scope): { repo?: string[]; owner?: string[] } => {
  const owner = wholeOrgs(scope);
  return {
    ...(scope.repos.length > 0 && { repo: scope.repos }),
    ...(owner.length > 0 && { owner }),
  };
};

/** The choice in the open filter panel before it applies: the scope, whose organizations are whole ones. */
export const draftOf = (scope: Scope): Scope => ({ orgs: wholeOrgs(scope), repos: scope.repos });

/** Whether the draft keeps the repository `repo`. */
export const picked = (draft: Scope, repo: string): boolean =>
  holds(draft.orgs, ownerOf(repo)) || holds(draft.repos, repo);

/** The draft with the whole organization `org` added, or removed with its repositories once it is whole. */
export const toggleOrg = (draft: Scope, org: string): Scope => {
  const repos = draft.repos.filter((repo) => !holds([org], ownerOf(repo)));
  return holds(draft.orgs, org)
    ? { orgs: draft.orgs.filter((one) => !holds([org], one)), repos }
    : { orgs: [...draft.orgs, org], repos };
};

/**
 * The draft with `repo` added or removed among the `known` repositories: removed from a whole organization, the rest of
 * its known repositories stay; added, it stays one repository, as the known ones may not be all the organization holds.
 */
export const toggleRepo = (draft: Scope, repo: string, known: readonly string[]): Scope => {
  const org = ownerOf(repo);
  const siblings = known.filter((one) => holds([org], ownerOf(one)));
  if (holds(draft.orgs, org)) {
    return {
      orgs: draft.orgs.filter((one) => !holds([org], one)),
      repos: [...draft.repos, ...siblings.filter((one) => !holds([repo], one))],
    };
  }
  return holds(draft.repos, repo)
    ? { ...draft, repos: draft.repos.filter((one) => !holds([repo], one)) }
    : { ...draft, repos: [...draft.repos, repo] };
};
