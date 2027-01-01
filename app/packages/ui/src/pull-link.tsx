import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ownerOf, shortRepoOf } from './github-page.ts';

/** A link to a pull request's page in the app. */
export const PullLink = ({
  repo,
  number,
  children,
  className,
}: {
  repo: string;
  number: number;
  children: ReactNode;
  className?: string;
}): ReactNode => (
  <Anchor
    {...(className !== undefined && { className })}
    renderRoot={(props) => (
      <Link
        to="/pulls/$owner/$repo/$number"
        params={{ owner: ownerOf(repo), repo: shortRepoOf(repo), number: String(number) }}
        {...props}
      />
    )}
  >
    {children}
  </Anchor>
);
