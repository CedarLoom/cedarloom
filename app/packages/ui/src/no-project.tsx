import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { CopyLine } from './copy-line.tsx';
import { Empty } from './listing.tsx';
import { text } from './message.ts';

/** The command that adds a project, its parts to fill in. */
export const ADD_PROJECT = 'cedarloom watch add <owner/repo> <path>';

/** The way to Home's first steps. */
export const FirstStepsLink = (): ReactNode => (
  <Anchor size="sm" renderRoot={(props) => <Link to="/" {...props} />}>
    {text('ui.projects.first-steps')}
  </Anchor>
);

/** That no project is watched and the command that adds one; with `link`, the way to Home's first steps, for another page. */
export const NoProject = ({ link = false }: { link?: boolean }): ReactNode => (
  <Empty
    below={
      <>
        <CopyLine line={ADD_PROJECT} />
        {link && <FirstStepsLink />}
      </>
    }
  >
    {text('ui.projects.empty')}
  </Empty>
);
