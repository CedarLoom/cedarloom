import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

/** A link to a pull request's page in the app, or to its `url` where its repository's name has more parts than owner/repo. */
export const PullLink = ({
  repo: name,
  number,
  url,
  children,
  opens,
  className,
}: {
  repo: string;
  number: number;
  url: string;
  children: ReactNode;
  /** Whether a click on its row follows it. */
  opens?: boolean;
  className?: string;
}): ReactNode => {
  const [owner = '', repo = '', ...more] = name.split('/');
  if (more.length > 0) {
    return (
      <Anchor href={url} data-opens={opens} {...(className !== undefined && { className })}>
        {children}
      </Anchor>
    );
  }
  return (
    <Anchor
      data-opens={opens}
      {...(className !== undefined && { className })}
      renderRoot={(props) => (
        <Link to="/pulls/$owner/$repo/$number" params={{ owner, repo, number: String(number) }} {...props} />
      )}
    >
      {children}
    </Anchor>
  );
};
