import { WorkMode } from '@cedarloom/core';
import { Button, Stack, Text, VisuallyHidden } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import './mode-slider.css';
import { SentAnswer } from './action.tsx';
import { SteadyLine } from './action-lines.tsx';
import type { Api } from './api.ts';
import { inTurn } from './in-turn.ts';
import type { Received } from './load.tsx';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { InUndo } from './frame.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { reread } from './project-reads.ts';
import { accepted, useRequest } from './request.ts';
import { type Said, SaidLine } from './said.tsx';
import { type Stop, StopSlider } from './stop-slider.tsx';

type Watched = components['schemas']['WatchedRepos'];
export type Change = components['schemas']['ModeChangeInput'];

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

type Entry = Watched['repos'][number];
type RepoChange = Extract<Change, { repo: string }>;
type OwnerChange = Extract<Change, { owner: string }>;

const afterRepo = (one: Entry, { repo, workMode }: RepoChange, owners: Watched['owners']): Entry => {
  if (!same(one.repo, repo)) return one;
  if (workMode !== 'follow') return { ...one, workMode, modeFrom: 'own' };
  const followed = owners.find(({ owner }) => same(owner, ownerOf(one.repo)))?.workMode;
  return { ...one, workMode: followed ?? 'maintain', modeFrom: 'owner' };
};

const afterOwner = (one: Entry, { owner, workMode, follow, own }: OwnerChange): Entry => {
  if (!same(ownerOf(one.repo), owner)) return one;
  const set = own?.find(({ repo }) => same(repo, one.repo));
  if (set !== undefined) return { ...one, workMode: set.workMode, modeFrom: 'own' };
  const follows = one.modeFrom !== 'own' || (follow?.some((repo) => same(repo, one.repo)) ?? false);
  return follows ? { ...one, workMode, modeFrom: 'owner' } : one;
};

/** `list` as `change` leaves it, as far as the list itself tells; the read after the change gives the rest. */
const changed = (list: Watched, change: Change): Watched => {
  if ('repo' in change) return { ...list, repos: list.repos.map((one) => afterRepo(one, change, list.owners)) };
  const owners = list.owners.map((one) =>
    same(one.owner, change.owner) ? { ...one, workMode: change.workMode } : one,
  );
  return { ...list, owners, repos: list.repos.map((one) => afterOwner(one, change)) };
};

/** Sets work modes: the list of the watched repositories holds them at once, and `made` gets the change that brings them back. */
const useModeChange = (client: Api) => {
  const queries = useQueryClient();
  return useRequest(async ({ change, made }: { change: Change; made: (before: Change | null) => void }) => {
    const { before } = accepted(await inTurn('settings', () => client.POST('/api/watcher/mode', { body: change })));
    const key = ['watcher', 'repos'];
    // A read that started before the change would bring the modes before it back.
    await queries.cancelQueries({ queryKey: key });
    queries.setQueryData<Received<Watched>>(key, (last) =>
      last?.answer.data === undefined
        ? last
        : { ...last, answer: { response: last.answer.response, data: changed(last.answer.data, change) } },
    );
    void queries.invalidateQueries({ queryKey: key });
    if ('repo' in change) void reread(queries, change.repo);
    else void queries.invalidateQueries({ queryKey: ['settings'] });
    made(before);
  });
};

/** A change made: what the page says of it, the setting Undo names, and the change that takes it back, null for none. */
export interface ModeChange {
  name: string;
  words: string;
  before: Change | null;
  /** A second step the page offers beside the line, such as bringing along the projects that stayed above. */
  more?: { label: string; change: Change; words: string };
}

/** What a project's mode, set on its own row or page, is said as. */
export const repoMade = (repo: string, mode: WorkMode, before: Change | null, own = false): ModeChange => ({
  name: text('ui.work-mode.name', { repo }),
  words: `${text(own ? 'ui.work-mode.own' : 'ui.work-mode.said', { repo: shortRepoOf(repo), mode })}. ${text('ui.work-mode.does', { mode })}.`,
  before,
});

/**
 * What a page does with the changes of work modes made on it: `send` makes one, which `say` then puts in words, `done`
 * takes one made elsewhere, `said` is the line that says the last one, with its Undo, and why one was `refused`, which `reset` forgets.
 */
export const useWorkModes = (
  client: Api,
): {
  send: (change: Change, say: (before: Change | null) => ModeChange) => void;
  done: (change: ModeChange) => void;
  said: ReactNode;
  refused: string | null;
  reset: () => void;
} => {
  const [last, setLast] = useState<(ModeChange & { id: number }) | null>(null);
  const request = useModeChange(client);
  const done = (change: ModeChange): void => {
    request.reset();
    setLast((before) => ({ ...change, id: (before?.id ?? 0) + 1 }));
  };
  const undo = ({ name }: ModeChange, change: Change): void =>
    void request.send({ change, made: () => done({ name, words: text('ui.work-mode.undone'), before: null }) });
  // One Undo brings back what was set before both steps: the second one's repositories had their own modes.
  const bring = ({ name, before }: ModeChange, { change, words }: NonNullable<ModeChange['more']>): void =>
    void request.send({
      change,
      made: (second) =>
        done({
          name,
          words,
          before: before !== null && second !== null && 'owner' in second ? { ...before, own: second.own ?? [] } : null,
        }),
    });
  const send = (change: Change, say: (before: Change | null) => ModeChange): void => {
    if (!request.sending) void request.send({ change, made: (before) => done(say(before)) });
  };
  return {
    send,
    done,
    said: <Line last={last} failed={request.error} undo={undo} bring={bring} />,
    refused: request.error,
    reset: request.reset,
  };
};

// The line of the last change, with its Undo and the second step it offers.
const Line = ({
  last,
  failed,
  undo,
  bring,
}: {
  last: (ModeChange & { id: number }) | null;
  failed: string | null;
  undo: (made: ModeChange, back: Change) => void;
  bring: (made: ModeChange, more: NonNullable<ModeChange['more']>) => void;
}): ReactNode => {
  const back = last?.before ?? null;
  const said: Said | null =
    last === null
      ? null
      : { id: last.id, name: last.name, words: last.words, undo: back === null ? null : () => undo(last, back) };
  const more = last?.more;
  return (
    <>
      <SaidLine said={said} failed={failed} />
      {last !== null && more !== undefined && (
        <InUndo>
          <Button size="compact-sm" variant="default" onClick={() => bring(last, more)}>
            {more.label}
          </Button>
        </InUndo>
      )}
    </>
  );
};

const does = (mode: WorkMode): string => text('ui.work-mode.does', { mode });

// Each mode as a stop, which holds what it does as a tooltip where the slider has no line for it.
const stopsOf = (narrow: boolean): Stop[] =>
  WorkMode.options.map((mode) => ({
    value: mode,
    label: text('ui.work-mode', { mode }),
    // The key below the table says what each does.
    ...(narrow && { hint: does(mode), describedBy: `projects-mode-${mode}` }),
  }));

// The line below on what the chosen mode does, as high as the longest of the three.
const Does = ({ id, mode }: { id: string; mode: WorkMode | null }): ReactNode => (
  <Text size="xs" c="dimmed" component="div" id={id}>
    <SteadyLine shown={mode === null ? '' : does(mode)} all={WorkMode.options.map(does)} />
  </Text>
);

type SliderProps = Pick<Parameters<typeof StopSlider>[0], 'asked' | 'byHand'> & {
  mode: WorkMode | null;
  pick: (next: WorkMode) => void;
  headedBy?: string;
  /** Names it where no element does. */
  name?: string;
  disabled?: boolean | undefined;
  narrow?: boolean;
  /** Followed from the organization. */
  quiet?: boolean;
  busy?: boolean;
};

/**
 * The one control of a work mode: Off, Maintain and Active as stops of a slider, with what the chosen one does in a line
 * below. A `narrow` one holds that as a tooltip instead.
 */
export const ModeSlider = ({
  mode,
  pick,
  headedBy,
  name,
  disabled,
  narrow = false,
  quiet,
  busy,
  ...slider
}: SliderProps): ReactNode => {
  const id = useId();
  return (
    <div className="mode-slider" data-narrow={narrow || undefined} data-quiet={quiet || undefined} aria-busy={busy}>
      {headedBy === undefined && <VisuallyHidden id={`${id}-name`}>{name}</VisuallyHidden>}
      <StopSlider
        {...slider}
        headedBy={headedBy ?? `${id}-name`}
        describedBy={narrow ? undefined : `${id}-does`}
        stops={stopsOf(narrow)}
        value={mode}
        disabled={disabled === true}
        pick={(next) => pick(WorkMode.parse(next))}
      />
      {!narrow && <Does id={`${id}-does`} mode={mode} />}
    </div>
  );
};

/** The slider of a watched repository's work mode, which saves a pick at once; calls `done` with a change once made. */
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
    if (change.sending) return;
    void change.send({
      change: { repo, workMode: next },
      made: (before) => {
        if (next !== mode) done(repoMade(repo, next, before));
      },
    });
  };
  return (
    <Stack gap={4} align="flex-start" maw="100%">
      <ModeSlider name={text('ui.work-mode.name', { repo })} mode={mode} pick={pick} busy={change.sending} byHand />
      <SentAnswer failed={change.error} />
    </Stack>
  );
};
