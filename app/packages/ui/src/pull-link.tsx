import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

/** A link to a pull request's page in the app, or to its `url` where its repository's name has more parts than owner/repo. */
export const PullLink = ({
  repo: name,
  number,
  url,
  children,
}: {
  repo: string;
  number: number;
  url: string;
  children: ReactNode;
}): ReactNode => {
  const [owner = '', repo = '', ...more] = name.split('/');
  if (more.length > 0) return <Anchor href={url}>{children}</Anchor>;
  return (
    <Anchor
      renderRoot={(props) => (
        <Link to="/pulls/$owner/$repo/$number" params={{ owner, repo, number: String(number) }} {...props} />
      )}
    >
      {children}
    </Anchor>
  );
};
