import { APP_RELEASES_URL, APP_REPO_URL, type IssueInfo, issueUrl } from '@cedarloom/core';
import { createContext, use } from 'react';
import type { components } from './openapi.d.ts';

export { APP_REPO_URL, issueUrl };

/** The owner (organization or user) segment of `owner/repo`, or the whole name when no slash is present. */
export const ownerOf = (repo: string): string => {
  const slash = repo.indexOf('/');
  return slash === -1 ? repo : repo.slice(0, slash);
};

/** The repository name without its owner prefix. */
export const shortRepoOf = (repo: string): string => {
  const slash = repo.indexOf('/');
  return slash === -1 ? repo : repo.slice(slash + 1);
};

/** The web pages of each repository and outside tracker, as their providers name them. */
export type Pages = components['schemas']['WatchedRepos']['pages'];

/** What a number names: `item` is one that may be an issue or a pull request. */
export type ItemKind = 'issue' | 'pullRequest' | 'item';

const REFERENCE = /^([\w.-]+(?:\/[\w.-]+){1,20})(?:#(\d+))?$/;
// An outside tracker's issue, as Jira's PROJ-12.
const KEYED = /^([\w-]+)-(\d+)$/;

/** The addresses of `pages`; null where none is known, never a guess at a host. */
export const linksOf = (pages: Pages) => {
  const known = new Map(Object.entries(pages).map(([name, page]) => [name.toLowerCase(), page]));
  const of = (name: string): Pages[string] | undefined => known.get(name.toLowerCase());
  const page = (repo: string, number: number | null, kind: ItemKind = 'item'): string | null =>
    number === null ? (of(repo)?.repository ?? null) : (of(repo)?.[kind]?.replace('{number}', String(number)) ?? null);
  return {
    /** A repository's page, or that of its issue or pull request. */
    page,
    /** The page of a reference `owner/repo`, `owner/repo#12` or, in an outside tracker, `KEY-12`. */
    reference: (reference: string, kind?: ItemKind): string | null => {
      const [, key, id] = KEYED.exec(reference) ?? [];
      if (key !== undefined) return page(key, Number(id), 'issue');
      const [, repo, number] = REFERENCE.exec(reference) ?? [];
      return repo === undefined ? null : page(repo, number === undefined ? null : Number(number), kind);
    },
    commit: (repo: string, sha: string): string | null => of(repo)?.commit?.replace('{sha}', sha) ?? null,
    rules: (repo: string): string | null => of(repo)?.rules ?? null,
    /** An organization or user page: what its repository's address holds before the repository. */
    owner: (owner: string): string | null => {
      for (const [name, { repository }] of known) {
        if (name.startsWith(`${owner.toLowerCase()}/`) && repository?.toLowerCase().endsWith(`/${name}`) === true) {
          return repository.slice(0, owner.length - name.length);
        }
      }
      return null;
    },
    /** A blocker of a ticket of `from`: `#12` lies there, `owner/repo#12` in another repository of the same host. */
    blocker: (from: string, ref: string): string | null => {
      const [named = '', number = ''] = ref.split('#');
      const repo = named === '' ? from : named;
      if (of(repo) !== undefined) return page(repo, Number(number), 'issue');
      const own = of(from)?.issue;
      const at = own?.toLowerCase().indexOf(`/${from.toLowerCase()}/`) ?? -1;
      return own == null || at < 0
        ? null
        : `${own.slice(0, at)}/${repo}${own.slice(at + from.length + 1)}`.replace('{number}', number);
    },
  };
};

export type Links = ReturnType<typeof linksOf>;

export const LinksContext = createContext<Links>(linksOf({}));
export const useLinks = (): Links => use(LinksContext);

const SEMVER = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/** The GitHub release notes page for the installed app version, falling back to the releases list when unknown. */
export const releaseNotesUrl = (version: string | null | undefined): string => {
  if (version == null) return APP_RELEASES_URL;
  const match = SEMVER.exec(version.trim());
  return match?.[1] === undefined ? APP_RELEASES_URL : `${APP_RELEASES_URL}/tag/v${match[1]}`;
};

interface NavigatorLike {
  userAgentData?: { platform?: string };
  platform?: string;
  userAgent?: string;
}

const OS_RULES: readonly (readonly [RegExp, 'macOS' | 'Windows' | 'Linux'])[] = [
  [/mac/, 'macOS'],
  [/win/, 'Windows'],
  [/linux|x11/, 'Linux'],
];

const navigatorSource = (nav?: NavigatorLike | null): NavigatorLike | null => {
  if (nav !== undefined) return nav;
  return typeof navigator === 'undefined' ? null : navigator;
};

/** Coarse OS name from the browser navigator; never includes hostnames, paths, accounts or raw user-agent strings. */
export const detectOs = (nav?: NavigatorLike | null): 'macOS' | 'Windows' | 'Linux' | 'unknown' => {
  const source = navigatorSource(nav);
  if (source === null) return 'unknown';
  const raw = [source.userAgentData?.platform, source.platform, source.userAgent]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return OS_RULES.find(([pattern]) => pattern.test(raw))?.[1] ?? 'unknown';
};

/** Builds safe bug-report fields from CLI compatibility, watcher state and OS without any private context. */
export const bugReportInfo = (
  compat: { status: string; app: string; version: string | null } | null,
  watcher: string,
  os: string = detectOs(),
): IssueInfo => ({
  app: compat === null ? 'unknown' : compat.app,
  cli: compat === null || compat.status === 'unknown' ? 'unknown' : (compat.version ?? 'not installed'),
  os,
  watcher,
});
