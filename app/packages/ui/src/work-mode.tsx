import { WorkMode } from '@cedarloom/core';
import { Button, Loader, Menu, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, ChevronDown, Eye, Hammer, type LucideIcon, Wrench } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { inTurn } from './in-turn.ts';
import type { Received } from './load.tsx';
import { shortRepoOf } from './github-page.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { reread } from './project-reads.ts';
import { accepted, useRequest } from './request.ts';
import { type Said, SaidLine } from './said.tsx';
import type { WatchedRepos } from './watched-repos.ts';

const ICONS: Record<WorkMode, LucideIcon> = { off: Ban, watch: Eye, fix: Wrench, build: Hammer };

// The four modes with what each does, the current one checked.
const Modes = ({ mode, pick }: { mode: WorkMode; pick: (next: WorkMode) => void }): ReactNode => (
  <Menu.RadioGroup value={mode}>
    {WorkMode.options.map((option) => {
      const Icon = ICONS[option];
      return (
        <Menu.RadioItem
          key={option}
          value={option}
          closeMenuOnClick
          // The menu opens on the current mode: on its first option, a quick Enter would switch the repository off.
          data-autofocus={option === mode || undefined}
          // Not the group's onChange, which skips the checked mode: after a failed reread that can be an outdated one.
          onClick={() => pick(option)}
          rightSection={<Icon size={16} aria-hidden />}
        >
          <Text size="sm" fw={option === mode ? 700 : 400}>
            {text('ui.work-mode', { mode: option })}
          </Text>
          <Text size="xs" c="dimmed">
            {text('ui.work-mode.does', { mode: option })}
          </Text>
        </Menu.RadioItem>
      );
    })}
  </Menu.RadioGroup>
);

type Repos = components['schemas']['WatchedRepos']['repos'];

/** `repos` with `repo` in `mode`; one that was off, so not among them, joins them. */
export const withMode = (repos: Repos, repo: string, mode: WorkMode): Repos =>
  repos.some((one) => one.repo === repo)
    ? repos.map((one) => (one.repo === repo ? { ...one, workMode: mode } : one))
    : [...repos, { repo, workMode: mode, clone: null }];

/** Sets the work mode of a repository: the list of the watched ones holds it at once. */
export const useModeChange = (client: Api) => {
  const queries = useQueryClient();
  const change = useRequest(async ({ repo, mode }: { repo: string; mode: WorkMode }) => {
    accepted(await inTurn('settings', () => client.POST('/api/watcher/mode', { body: { repo, workMode: mode } })));
    const key = ['watcher', 'repos'];
    // A read that started before the change would bring the mode before it back.
    await queries.cancelQueries({ queryKey: key });
    queries.setQueryData<Received<components['schemas']['WatchedRepos']>>(key, (last) =>
      last?.answer.data === undefined
        ? last
        : {
            ...last,
            answer: {
              response: last.answer.response,
              data: { ...last.answer.data, repos: withMode(last.answer.data.repos, repo, mode) },
            },
          },
    );
    void reread(queries, repo);
  });
  return change;
};

export interface ModeChange {
  repo: string;
  from: WorkMode;
  to: WorkMode;
}

/**
 * What a page does with the changes of work modes made on it: `done` reads the watched repositories anew, `said` is the line
 * that says the last change, with its Undo. A page shows it outside its list, which a repository set to Off leaves.
 */
export const useWorkModes = (
  client: Api,
  { refresh }: Pick<WatchedRepos, 'refresh'>,
): { done: (change: ModeChange) => void; said: ReactNode } => {
  const [said, setSaid] = useState<Said | null>(null);
  const back = useModeChange(client);
  const say = (next: Omit<Said, 'id'>): void => setSaid((last) => ({ ...next, id: (last?.id ?? 0) + 1 }));
  const undo = ({ repo, from }: ModeChange): void =>
    void back.send({ repo, mode: from }).then((answered) => {
      if (!answered) return;
      const key = text('ui.work-mode.name', { repo: shortRepoOf(repo) });
      say({ name: key, words: text('ui.settings.undone', { key }), undo: null });
      refresh();
    });
  const done = (change: ModeChange): void => {
    const { repo, from, to } = change;
    refresh();
    if (from === to) return;
    back.reset();
    say({
      name: text('ui.work-mode.name', { repo }),
      words: text('ui.work-mode.said', { repo: shortRepoOf(repo), mode: to }),
      undo: () => undo(change),
      // The row moves to or from the ones that are off, so the menu that had the focus is gone.
      focus: from === 'off' || to === 'off',
    });
  };
  return { done, said: <SaidLine said={said} failed={back.error} /> };
};

/** The work mode of a watched repository as an icon and its name, a button that opens the menu of the four modes, each with what it does; calls `done` with a change once made. */
export const WorkModeControl = ({
  client,
  repo,
  mode,
  done,
}: {
  client: Api;
  repo: string;
  mode: WorkMode;
  done: (change: ModeChange) => void;
}): ReactNode => {
  const change = useModeChange(client);
  const pick = (next: WorkMode): void => {
    if (!change.sending)
      void change.send({ repo, mode: next }).then((answered) => answered && done({ repo, from: mode, to: next }));
  };
  const Current = ICONS[mode];
  return (
    <Stack gap={4} align="flex-start">
      {/* Mantine's focus placeholder is a focusable child a menu may not hold; the current mode takes the focus. */}
      <Menu position="bottom-start" withinPortal withInitialFocusPlaceholder={false}>
        <Menu.Target>
          <Button
            size="compact-xs"
            variant="default"
            // Not `loading`, which disables the button: the closing menu could not give it the focus back.
            aria-busy={change.sending}
            leftSection={change.sending ? <Loader size={12} aria-hidden /> : <Current size={12} aria-hidden />}
            rightSection={<ChevronDown size={12} aria-hidden />}
            aria-label={text('ui.work-mode.button', { mode, repo })}
          >
            {text('ui.work-mode', { mode })}
          </Button>
        </Menu.Target>
        <Menu.Dropdown maw="calc(100vw - 2rem)">
          <Modes mode={mode} pick={pick} />
        </Menu.Dropdown>
      </Menu>
      <SentAnswer failed={change.error} />
    </Stack>
  );
};
