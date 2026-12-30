import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ownerOf, shortRepoOf } from './github-page.ts';

/** A link to a pull request's page in the app. */
export const PullLink = ({
  repo,
  number,
  children,
  opens,
  className,
}: {
  repo: string;
  number: number;
  children: ReactNode;
  /** Whether a click on its row follows it. */
  opens?: boolean;
  className?: string;
}): ReactNode => (
  <Anchor
    data-opens={opens}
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
