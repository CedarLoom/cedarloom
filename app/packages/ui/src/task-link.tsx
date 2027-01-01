import type { ReactNode } from 'react';
import { useLinks } from './github-page.ts';
import { PageLink } from './page-link.tsx';

/** A task's pull request or issue on its host, or its repository when either is absent. */
export const TaskLink = ({
  repo,
  issue,
  pr,
}: {
  repo: string | null;
  issue: number | null;
  pr: number | null;
}): ReactNode => {
  const links = useLinks();
  const [kind, number] = pr === null ? (['issue', issue] as const) : (['pullRequest', pr] as const);
  if (repo === null || number === null) return repo;
  return <PageLink href={links.page(repo, number, kind)}>{`${repo}#${String(number)}`}</PageLink>;
};
