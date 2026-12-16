import { APP_ISSUES_URL, APP_REPO_URL } from '@cedarloom/core';

/** GitHub, where the watched repositories live. */
export const GITHUB = 'https://github.com';

export { APP_REPO_URL };

/** A repository's page, or its issue's; GitHub forwards an issue address to the pull request of that number. */
export const pageOf = (repo: string, number: number | null): string =>
  number === null ? `${GITHUB}/${repo}` : `${GITHUB}/${repo}/issues/${String(number)}`;

const REFERENCE = /^([\w.-]+\/[\w.-]+)(?:#(\d+))?$/;

/** The page of a reference `owner/repo` or `owner/repo#12`, else null. */
export const referencePage = (reference: string): string | null => {
  const [, repo, number] = REFERENCE.exec(reference) ?? [];
  return repo === undefined ? null : pageOf(repo, number === undefined ? null : Number(number));
};

/** A prefilled CedarLoom/app issue form for reporting a bug from the current view; the user reviews and submits it. */
export const bugReportUrl = (view: string, compat: { app: string; installed: string | null } | null): string => {
  const lines = [
    '## What happened',
    '',
    '',
    '## Environment',
    `- View: ${view}`,
    ...(compat === null ? [] : [`- App: ${compat.app}`, `- CLI: ${compat.installed ?? 'not installed'}`]),
  ];
  const params = new URLSearchParams({ labels: 'bug', body: lines.join('\n') });
  return `${APP_ISSUES_URL}/new?${params.toString()}`;
};
