import type { WorkMode } from '@cedarloom/core';
import { Switch } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { useLost } from './frame.tsx';
import { shortRepoOf } from './github-page.ts';
import { None } from './listing.tsx';
import { text } from './message.ts';
import { type Said, SaidLine } from './said.tsx';
import { modeIn, type WatchedRepos } from './watched-repos.ts';
import { useModeChange } from './work-mode.tsx';

interface Change {
  repo: string;
  from: WorkMode;
  to: WorkMode;
}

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
  changed: (change: Change | null) => void;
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
  const [said, setSaid] = useState<Said | null>(null);
  const back = useModeChange(client);
  const say = (next: Omit<Said, 'id'>): void => setSaid((last) => ({ ...next, id: (last?.id ?? 0) + 1 }));
  const undo = ({ repo, from }: Change): void =>
    void back.send({ repo, mode: from }).then((answered) => {
      if (!answered) return;
      const name = text('ui.new-work.label', { repo: shortRepoOf(repo) });
      say({ name, words: text('ui.settings.undone', { key: name }), undo: null });
    });
  const changed = (change: Change | null): void => {
    back.reset();
    if (change === null) setSaid(null);
    else
      say({
        name: text('ui.new-work.label', { repo: change.repo }),
        words: text('ui.new-work.said', { repo: shortRepoOf(change.repo), on: String(change.to === 'build') }),
        undo: () => undo(change),
      });
  };
  return {
    cell: (repo) => {
      const mode = modeIn(watched, repo);
      return mode === null || mode === undefined ? (
        <None />
      ) : (
        <NewWork client={client} repo={repo} mode={mode} changed={changed} />
      );
    },
    said: <SaidLine said={said} failed={back.error} />,
  };
};
