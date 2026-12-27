import type { WorkMode } from '@cedarloom/core';
import { Switch } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { useLost } from './frame.tsx';
import { shortRepoOf } from './github-page.ts';
import { None } from './listing.tsx';
import { text } from './message.ts';
import { SaidLine } from './said.tsx';
import { modeIn, type WatchedRepos } from './watched-repos.ts';
import { type ModeChange, useModeChange, useModeSaid } from './work-mode.tsx';

// New work of one project: its mode Build, or Fix, in which what runs still ends.
const NewWork = ({
  client,
  repo,
  mode,
  changed,
}: {
  client: Api;
  repo: string;
  mode: WorkMode;
  changed: (change: ModeChange | null) => void;
}): ReactNode => {
  const change = useModeChange(client);
  const locked = [useLost(), useReadOnly()].includes(true);
  const on = (change.sending ? change.variables?.mode : mode) === 'build';
  return (
    <>
      <Switch
        className="new-work"
        aria-label={text('ui.new-work.label', { repo })}
        checked={on}
        disabled={locked}
        onChange={() => {
          if (change.sending) return;
          const to = on ? 'fix' : 'build';
          changed(null);
          void change.send({ repo, mode: to }).then((answered) => answered && changed({ repo, from: mode, to }));
        }}
      />
      <SaidLine said={null} failed={change.error} />
    </>
  );
};

/** The "New work" switch of each project of the list, and the line that says the last change, with its Undo. */
export const useNewWork = (
  client: Api,
  watched: WatchedRepos,
): { cell: (repo: string) => ReactNode; said: ReactNode } => {
  const { changed, said } = useModeSaid(client, {
    name: (repo) => text('ui.new-work.label', { repo }),
    words: ({ repo, to }) => text('ui.new-work.said', { repo: shortRepoOf(repo), on: String(to === 'build') }),
  });
  return {
    cell: (repo) => {
      const mode = modeIn(watched, repo);
      return mode === null || mode === undefined ? (
        <None />
      ) : (
        <NewWork client={client} repo={repo} mode={mode} changed={changed} />
      );
    },
    said,
  };
};
