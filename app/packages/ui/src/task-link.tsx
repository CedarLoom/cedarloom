import { Anchor } from '@mantine/core';
import type { ReactNode } from 'react';
import { GITHUB } from './github-page.ts';

/** A task's pull request or issue on GitHub, or `fallback` (its repository by default) when either is absent. */
export const TaskLink = ({
  repo,
  issue,
  pr,
  fallback = repo,
}: {
  repo: string | null;
  issue: number | null;
  pr: number | null;
  fallback?: ReactNode;
}): ReactNode => {
  const [path, number] = pr === null ? ['issues', issue] : ['pull', pr];
  if (repo === null || number === null) return fallback;
  return <Anchor href={`${GITHUB}/${repo}/${path}/${String(number)}`}>{`${repo}#${String(number)}`}</Anchor>;
};
