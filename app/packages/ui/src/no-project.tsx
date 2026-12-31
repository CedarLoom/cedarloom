import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { CopyLine } from './copy-line.tsx';
import { Empty } from './listing.tsx';
import { text } from './message.ts';

/** The command that sets up a project, run in its folder. */
export const SETUP_PROJECT = 'cedarloom setup';

/** The way to Home's first steps. */
export const FirstStepsLink = (): ReactNode => (
  <Anchor size="sm" renderRoot={(props) => <Link to="/" {...props} />}>
    {text('ui.projects.first-steps')}
  </Anchor>
);

/** That no project is watched and the command that sets one up; with `link`, the way to Home's first steps, for another page. */
export const NoProject = ({ link = false }: { link?: boolean }): ReactNode => (
  <Empty
    below={
      <>
        <CopyLine line={SETUP_PROJECT} />
        {link && <FirstStepsLink />}
      </>
    }
  >
    {text('ui.projects.empty')}
  </Empty>
);
