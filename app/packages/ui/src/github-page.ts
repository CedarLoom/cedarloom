/** GitHub, where the watched repositories live. */
export const GITHUB = 'https://github.com';

/** A repository's page, or its issue's; GitHub forwards an issue address to the pull request of that number. */
export const pageOf = (repo: string, number: number | null): string =>
  number === null ? `${GITHUB}/${repo}` : `${GITHUB}/${repo}/issues/${String(number)}`;

const REFERENCE = /^([\w.-]+\/[\w.-]+)(?:#(\d+))?$/;

/** The page of a reference `owner/repo` or `owner/repo#12`, else null. */
export const referencePage = (reference: string): string | null => {
  const [, repo, number] = REFERENCE.exec(reference) ?? [];
  return repo === undefined ? null : pageOf(repo, number === undefined ? null : Number(number));
};
