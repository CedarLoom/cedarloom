import { APP_ISSUES_URL, APP_RELEASES_URL, APP_REPO_URL } from '@cedarloom/core';

/** GitHub, where the watched repositories live. */
export const GITHUB = 'https://github.com';

export { APP_RELEASES_URL, APP_REPO_URL };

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

/** An organization or user page on GitHub. */
export const ownerPage = (owner: string): string => `${GITHUB}/${owner}`;

/** A repository's page, or its issue's; GitHub forwards an issue address to the pull request of that number. */
export const pageOf = (repo: string, number: number | null): string =>
  number === null ? `${GITHUB}/${repo}` : `${GITHUB}/${repo}/issues/${String(number)}`;

const REFERENCE = /^([\w.-]+\/[\w.-]+)(?:#(\d+))?$/;

/** The page of a reference `owner/repo` or `owner/repo#12`, else null. */
export const referencePage = (reference: string): string | null => {
  const [, repo, number] = REFERENCE.exec(reference) ?? [];
  return repo === undefined ? null : pageOf(repo, number === undefined ? null : Number(number));
};

/** Items grouped by their repository's owner, in alphabetical owner order, with each owner's summed count. */
export interface OwnerGroup<T> {
  owner: string;
  count: number;
  items: T[];
}

export const groupByOwner = <T>(
  items: readonly T[],
  repoOf: (item: T) => string,
  countOf: (item: T) => number,
): OwnerGroup<T>[] => {
  const groups = new Map<string, OwnerGroup<T>>();
  for (const item of items) {
    const owner = ownerOf(repoOf(item));
    const entry = groups.get(owner) ?? { owner, count: 0, items: [] };
    entry.count += countOf(item);
    entry.items.push(item);
    groups.set(owner, entry);
  }
  return [...groups.values()].toSorted((a, b) => a.owner.localeCompare(b.owner));
};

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

/** Information prefilled in a bug report: app version, CedarLoom version, OS and watcher state only. */
export interface BugReportInfo {
  app: string;
  cli: string;
  os: string;
  watcher: string;
}

/** Builds safe bug-report fields from CLI compatibility, watcher state and OS without any private context. */
export const bugReportInfo = (
  compat: { status: string; app: string; version: string | null } | null,
  watcher: string,
  os: string = detectOs(),
): BugReportInfo => ({
  app: compat === null ? 'unknown' : compat.app,
  cli: compat === null || compat.status === 'unknown' ? 'unknown' : (compat.version ?? 'not installed'),
  os,
  watcher,
});

/** A bug report form of the app's repository, labeled app, with its version and environment fields prefilled; contains no paths, tokens, accounts or repo names. */
export const bugReportUrl = ({ app, cli, os, watcher }: BugReportInfo): string => {
  const environment = [`- App: ${app}`, `- CedarLoom: ${cli}`, `- OS: ${os}`, `- Watcher: ${watcher}`];
  const params = new URLSearchParams({
    template: 'bug.yml',
    labels: 'app',
    version: app,
    environment: environment.join('\n'),
  });
  return `${APP_ISSUES_URL}/new?${params.toString()}`;
};
