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

/** A filter option with the items of the current view it keeps. */
export interface Option {
  value: string;
  count: number;
}

/** The repository of a reference such as `owner/repo#12`, or the owner alone when it names no repository. */
const repoOf = (ref: string): string => ref.split('#')[0] ?? '';

/** The organization of a reference. */
const ownerOf = (ref: string): string => ref.split('/')[0] ?? '';

/**
 * Whether the scope keeps an item of `ref`: its organization is chosen and its repository is chosen; a reference to an
 * organization alone passes the repository list.
 */
export const inScope = ({ orgs, repos }: Scope, ref: string): boolean => {
  const repo = repoOf(ref);
  return (
    (orgs.length === 0 || orgs.includes(ownerOf(repo))) &&
    (repos.length === 0 || repos.includes(repo) || !repo.includes('/'))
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

// Each value once, sorted, with its count; a chosen value the data lacks counts 0, so it stays to remove.
const optionsOf = (counts: Map<string, number>, chosen: readonly string[]): Option[] =>
  [...new Set([...counts.keys(), ...chosen])].toSorted().map((value) => ({ value, count: counts.get(value) ?? 0 }));

/**
 * The organizations and repositories to choose from, with the items of each among `refs`, the current view's: the
 * repositories only of the chosen organizations.
 */
export const optionsFor = (refs: readonly string[], scope: Scope): { orgs: Option[]; repos: Option[] } => {
  const orgs = new Map<string, number>();
  const repos = new Map<string, number>();
  for (const repo of refs.map(repoOf).filter((ref) => ref.includes('/'))) {
    orgs.set(ownerOf(repo), (orgs.get(ownerOf(repo)) ?? 0) + 1);
    if (scope.orgs.length === 0 || scope.orgs.includes(ownerOf(repo))) repos.set(repo, (repos.get(repo) ?? 0) + 1);
  }
  return { orgs: optionsOf(orgs, scope.orgs), repos: optionsOf(repos, scope.repos) };
};

/**
 * The scope as the server's measures take it, where an item of any named repository or owner counts: the chosen
 * repositories, which lie in the chosen organizations, else those organizations.
 */
export const measureQuery = ({ orgs, repos }: Scope): { repo?: string[]; owner?: string[] } => {
  if (repos.length > 0) return { repo: repos };
  return orgs.length > 0 ? { owner: orgs } : {};
};
