import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { CopyLine } from './copy-line.tsx';
import { dataOf, useAnswer } from './load.tsx';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { commandMissing, type WatchedRepos, watchesNone } from './watched-repos.ts';

/** The command that sets up a project, run in its folder. */
export const SETUP_PROJECT = 'cedarloom setup';

/** The way to Home's first steps. */
export const FirstStepsLink = (): ReactNode => (
  <Anchor size="sm" renderRoot={(props) => <Link to="/" {...props} />}>
    {text('ui.projects.first-steps')}
  </Anchor>
);

/** The command that installs the `cedarloom` command at this app's version, which the shell reads. */
export const InstallLine = (): ReactNode => {
  const compat = dataOf(useAnswer<components['schemas']['CliCompat']>(['cli-compat'], null).answered);
  const version = compat === null ? '' : `@${compat.app}`;
  return <CopyLine line={`npm install --global @cedarloom/cli${version}`} />;
};

/**
 * That no project is watched and the command that sets one up, after the command's install with `install`, and the way
 * to Home's first steps.
 */
export const NoProject = ({ install = false }: { install?: boolean }): ReactNode => (
  <Empty
    below={
      <>
        {install && (
          <>
            {text('ui.home.step', { step: 'install' })}
            <InstallLine />
          </>
        )}
        <CopyLine line={SETUP_PROJECT} />
        <FirstStepsLink />
      </>
    }
  >
    {text('ui.projects.empty')}
  </Empty>
);

/** What a page that needs a project shows while there is none or the command is missing, else null. */
export const leadToSteps = (watched: WatchedRepos): ReactNode => {
  if (commandMissing(watched)) return <NoProject install />;
  return watchesNone(watched) ? <NoProject /> : null;
};
