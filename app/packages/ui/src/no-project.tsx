import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { CopyLine } from './copy-line.tsx';
import { Empty } from './listing.tsx';
import { text } from './message.ts';

/** That no project is watched and the command that adds one; with `link`, the way to Projects, for another page. */
export const NoProject = ({ link = false }: { link?: boolean }): ReactNode => (
  <Empty
    below={
      <>
        <CopyLine line="cedarloom watch add <owner/repo> <path>" />
        {link && (
          <Anchor size="sm" renderRoot={(props) => <Link to="/projects" {...props} />}>
            {text('ui.view', { view: 'projects' })}
          </Anchor>
        )}
      </>
    }
  >
    {text('ui.projects.empty')}
  </Empty>
);
