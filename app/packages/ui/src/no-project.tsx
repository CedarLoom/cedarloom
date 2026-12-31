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

/** The step that installs the command the other steps run. */
export const InstallStep = (): ReactNode => (
  <>
    {text('ui.home.step', { step: 'install' })}
    <CopyLine line="npm install --global @cedarloom/cli" />
  </>
);

/**
 * That no project is watched and the command that sets one up, after the command's install with `install`; with `link`,
 * the way to Home's first steps, for another page.
 */
export const NoProject = ({ link = false, install = false }: { link?: boolean; install?: boolean }): ReactNode => (
  <Empty
    below={
      <>
        {install && <InstallStep />}
        <CopyLine line={SETUP_PROJECT} />
        {link && <FirstStepsLink />}
      </>
    }
  >
    {text('ui.projects.empty')}
  </Empty>
);
