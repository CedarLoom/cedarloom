import { WorkMode } from '@cedarloom/core';
import { Anchor, Text, VisuallyHidden } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { ChevronDown, CircleX } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import { ProjectTools } from './project-changes.tsx';
import type { MatrixTask } from './project-matrix.ts';
import { TASK_STATES, type TaskState } from './factory-map.ts';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { None } from './listing.tsx';
import { text } from './message.ts';
import { type Organization, ownersOwn, type Project, stuckOf, tasksOf } from './projects-model.ts';
import { TaskSquare } from './task-square.tsx';
import { repoMade, type useWorkModes } from './work-mode.tsx';

export type Send = ReturnType<typeof useWorkModes>['send'];

// A number that opens its tasks; a zero opens nothing, so it is no button and no stop for the Tab key.
const NumberButton = ({
  who,
  state,
  tasks,
  picked,
  pick,
}: {
  who: string;
  state: TaskState;
  tasks: readonly MatrixTask[] | null;
  picked: boolean;
  pick: () => void;
}): ReactNode => {
  if (tasks === null) return <None />;
  if (tasks.length === 0) {
    return (
      <span className="projects-cell" data-zero>
        0
      </span>
    );
  }
  const stuck = stuckOf(tasks, state);
  return (
    <button type="button" className="projects-cell" aria-pressed={picked} onClick={pick}>
      <VisuallyHidden>{`${who}, ${text('ui.column', { column: state })}: `}</VisuallyHidden>
      {state === 'needs' && <TaskSquare state="needs" />}
      {tasks.length - stuck}
      {stuck > 0 && (
        <span className="projects-stuck">
          <VisuallyHidden>{`, ${text('ui.board.stuck')} `}</VisuallyHidden>
          <TaskSquare state={state} stuck />
          {stuck}
        </span>
      )}
    </button>
  );
};

const Numbers = ({
  who,
  projects,
  picked,
  pick,
}: {
  who: string;
  projects: readonly Project[];
  picked: TaskState | null;
  pick: (state: TaskState) => void;
}): ReactNode =>
  TASK_STATES.map((state) => (
    <td role="cell" key={state} data-state={state}>
      <NumberButton
        who={who}
        state={state}
        tasks={tasksOf(projects, state)}
        picked={picked === state}
        pick={() => pick(state)}
      />
    </td>
  ));

const arrows = (event: KeyboardEvent<HTMLButtonElement>): void => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const next =
    event.key === 'ArrowLeft' ? event.currentTarget.previousElementSibling : event.currentTarget.nextElementSibling;
  if (next instanceof HTMLElement) next.focus();
};

// Three buttons, not three radios: the arrow keys move between them and only Enter or Space switches, so no mode is set in
// passing.
const Switch = ({
  name,
  mode,
  set,
  pick,
}: {
  name: string;
  mode: WorkMode;
  /** Set on this row rather than followed. */
  set: boolean;
  pick: (next: WorkMode) => void;
}): ReactNode => (
  <div className="projects-switch" data-set={set || undefined} role="toolbar" aria-label={name}>
    {WorkMode.options.map((option) => (
      <button
        key={option}
        type="button"
        data-mode={option}
        aria-pressed={option === mode}
        aria-describedby={`projects-mode-${option}`}
        title={text('ui.work-mode.does', { mode: option })}
        tabIndex={option === mode ? 0 : -1}
        onClick={() => pick(option)}
        onKeyDown={arrows}
      >
        {text('ui.work-mode', { mode: option })}
      </button>
    ))}
  </div>
);

const Failing = ({ count }: { count: number }): ReactNode => (
  <span className="projects-bad">
    <CircleX size={12} aria-hidden />
    {text('ui.projects.failing', { count })}
  </span>
);

// The switch of a project, with Follow where it has a setting of its own.
const ProjectMode = ({
  project: { repo, mode, modeFrom },
  organization,
  lone,
  send,
}: {
  project: Project;
  organization: Organization;
  lone: boolean;
  send: Send;
}): ReactNode => {
  const { owner, mode: back } = organization;
  const short = shortRepoOf(repo);
  const own = modeFrom === 'own' && back !== null && !lone;
  const set = (next: WorkMode): void => {
    // A follower's own current mode is still a change: it then stays where the organization moves.
    if (next === mode && (lone || modeFrom === 'own')) return;
    send({ repo, workMode: next }, (before) => repoMade(repo, next, before, !lone && back !== null));
  };
  const follow = (button: HTMLElement, to: WorkMode): void => {
    // The button goes with the own setting, so the switch takes the focus.
    button.closest('td')?.querySelector<HTMLElement>(`[data-mode="${to}"]`)?.focus();
    send({ repo, workMode: 'follow' }, (before) => ({
      name: text('ui.work-mode.name', { repo }),
      words: `${text('ui.work-mode.followed', { repo: short, owner, mode: to })}. ${text('ui.work-mode.does', { mode: to })}.`,
      before,
    }));
  };
  return (
    <div className="projects-modebox">
      <Switch name={text('ui.work-mode.name', { repo })} mode={mode} set={modeFrom === 'own' || lone} pick={set} />
      {own && (
        <span className="projects-slot">
          <b>{text('ui.projects.own')}</b>
          <button
            type="button"
            className="projects-follow"
            aria-label={text('ui.projects.follow-name', { repo: short, owner })}
            onClick={(event) => follow(event.currentTarget, back)}
          >
            {text('ui.projects.follow')}
          </button>
        </span>
      )}
    </div>
  );
};

/** A project's row: its name, which opens its page, its state, its numbers and its switch. */
export const ProjectRow = ({
  project,
  organization,
  lone,
  send,
  picked,
  pick,
}: {
  project: Project;
  organization: Organization;
  lone: boolean;
  send: Send;
  picked: TaskState | null;
  pick: (state: TaskState) => void;
}): ReactNode => {
  const { repo, mode, waiting, failing } = project;
  const short = shortRepoOf(repo);
  return (
    <tr role="row" className="projects-project" data-off={mode === 'off' || undefined}>
      <th role="rowheader" scope="row">
        <Anchor
          fw={600}
          renderRoot={(props) => (
            <Link to="/projects/$owner/$repo" params={{ owner: ownerOf(repo), repo: short }} {...props} />
          )}
        >
          {short}
        </Anchor>
        {lone && (
          <Text size="sm" c="dimmed">
            {organization.owner}
          </Text>
        )}
      </th>
      <td role="cell" className="projects-state">
        {failing ? (
          <Failing count={1} />
        ) : (
          (waiting ?? 0) > 0 && <span>{text('ui.projects.waiting', { count: waiting })}</span>
        )}
      </td>
      <Numbers who={repo} projects={[project]} picked={picked} pick={pick} />
      <td role="cell" className="projects-mode">
        <ProjectMode project={project} organization={organization} lone={lone} send={send} />
        <ProjectTools repo={repo} clone={project.clone} />
      </td>
    </tr>
  );
};

// The organization's name, which folds its projects away, over their count and the way to its settings.
const OrganizationName = ({
  owner,
  count,
  open,
  toggle,
}: {
  owner: string;
  count: number;
  open: boolean;
  toggle: () => void;
}): ReactNode => (
  <th role="rowheader" scope="row">
    <button type="button" className="projects-fold" aria-expanded={open} onClick={toggle}>
      <ChevronDown size={14} aria-hidden />
      <b>{owner}</b>
    </button>
    <Text size="sm" c="dimmed" className="projects-sub">
      {text('ui.projects.count', { count })}
      <Anchor
        size="sm"
        aria-label={text('ui.organization.link', { owner })}
        renderRoot={(props) => <Link to="/settings" search={{ place: owner }} {...props} />}
      >
        {text('ui.view', { view: 'settings' })}
      </Anchor>
    </Text>
  </th>
);

/** An organization's row: the sums of its projects' numbers and, where it is watched as a whole, its switch. */
export const OrganizationRow = ({
  organization,
  shown,
  open,
  toggle,
  setMode,
  picked,
  pick,
}: {
  organization: Organization;
  /** Those the filter keeps, which the numbers count. */
  shown: readonly Project[];
  open: boolean;
  toggle: () => void;
  setMode: (mode: WorkMode) => void;
  picked: TaskState | null;
  pick: (state: TaskState) => void;
}): ReactNode => {
  const { owner, mode, projects } = organization;
  const failing = shown.filter((one) => one.failing).length;
  const waiting = shown.reduce((sum, one) => sum + (one.modeFrom === 'own' ? 0 : (one.waiting ?? 0)), 0);
  const keep = ownersOwn(organization).length;
  return (
    <tr role="row" className="projects-organization">
      <OrganizationName owner={owner} count={projects.length} open={open} toggle={toggle} />
      <td role="cell" className="projects-state">
        {failing > 0 && <Failing count={failing} />}
        {waiting > 0 && <span>{text('ui.projects.waiting', { count: waiting })}</span>}
      </td>
      <Numbers who={owner} projects={shown} picked={picked} pick={pick} />
      <td role="cell" className="projects-mode">
        {mode !== null && (
          <div className="projects-modebox">
            <Switch name={text('ui.projects.switch-name', { owner })} mode={mode} set pick={setMode} />
            {keep > 0 && <span className="projects-slot">{text('ui.projects.keeps', { count: keep })}</span>}
          </div>
        )}
      </td>
    </tr>
  );
};

/** The head of a number's column, with the total of all organizations where more than one shows. */
export const Head = ({ state, projects }: { state: TaskState; projects: readonly Project[] | null }): ReactNode => {
  const tasks = projects === null ? null : tasksOf(projects, state);
  const stuck = stuckOf(tasks ?? [], state);
  return (
    <th role="columnheader" scope="col">
      <span>{text('ui.column', { column: state })}</span>
      <span className="projects-total">
        {tasks !== null && <b>{tasks.length - stuck}</b>}
        {stuck > 0 && (
          <>
            , {text('ui.board.stuck')} <b>{stuck}</b>
          </>
        )}
      </span>
    </th>
  );
};
