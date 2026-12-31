import { WorkMode } from '@cedarloom/core';
import type { ProjectMatrixData, MatrixTask } from './project-matrix.ts';
import { TASK_STATES, type TaskState } from './factory-map.ts';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import type { Change, ModeChange } from './work-mode.tsx';

type Schemas = components['schemas'];
type Watched = Schemas['WatchedRepos']['repos'][number];

/** A project of the watched ones with what its row shows. */
export interface Project extends Pick<Watched, 'repo' | 'modeFrom' | 'clone'> {
  mode: WorkMode;
  /** The tickets that would start if it were Active; 0 where it is, null where the watcher has not read them. */
  waiting: number | null;
  failing: boolean;
  /** Its tasks by state; null where they could not be read. */
  cells: Record<TaskState, MatrixTask[]> | null;
}

/** The projects of one organization or user. */
export interface Organization {
  owner: string;
  /** Its own work mode; null where the watcher does not watch it as a whole, so it has no switch. */
  mode: WorkMode | null;
  projects: Project[];
}

const projectOf = (
  { repo, workMode, modeFrom, wouldStart, clone }: Watched,
  cells: Project['cells'],
  states: Schemas['ProjectStates'] | null,
): Project => {
  const checks = states?.projects.find((one) => one.repo === repo)?.checks;
  const active = workMode === 'active';
  return {
    repo,
    clone,
    mode: workMode,
    modeFrom,
    waiting: active ? 0 : wouldStart,
    failing: checks === 'FAILURE' || checks === 'ERROR',
    // A ticket is ready only where its project is Active; elsewhere it waits, as the state says.
    cells: cells === null || active ? cells : { ...cells, queued: [] },
  };
};

/** The watched projects under their organizations, both by name. */
export const organizationsOf = (
  { repos, owners }: Schemas['WatchedRepos'],
  matrix: ProjectMatrixData | null,
  states: Schemas['ProjectStates'] | null,
): Organization[] => {
  const rows = new Map(matrix?.rows.map((row) => [row.repo.toLowerCase(), row.cells]));
  const projects = repos.map((one) => projectOf(one, rows.get(one.repo.toLowerCase()) ?? null, states));
  // The host names an owner without case, and a config may write it in another.
  const names = new Map(projects.map(({ repo }) => [ownerOf(repo).toLowerCase(), ownerOf(repo)]));
  return [...names.values()]
    .toSorted((a, b) => a.localeCompare(b))
    .map((owner) => ({
      owner,
      mode: owners.find((one) => one.owner.toLowerCase() === owner.toLowerCase())?.workMode ?? null,
      projects: projects
        .filter(({ repo }) => ownerOf(repo).toLowerCase() === owner.toLowerCase())
        .toSorted((a, b) => shortRepoOf(a.repo).localeCompare(shortRepoOf(b.repo))),
    }));
};

/** Whether a project has something to show: a problem, a task, or tasks that could not be read. */
export const busy = ({ failing, cells }: Project): boolean =>
  failing || cells === null || TASK_STATES.some((state) => cells[state].length > 0);

export const tasksOf = (projects: readonly Project[], state: TaskState): MatrixTask[] | null =>
  projects.some(({ cells }) => cells === null) ? null : projects.flatMap(({ cells }) => cells?.[state] ?? []);

export const stuckOf = (tasks: readonly MatrixTask[], state: TaskState): number =>
  state === 'working' ? tasks.filter((task) => task.stuck).length : 0;

/** The number whose tasks the side column lists: an organization's, or one project's. */
export interface Picked {
  owner: string;
  repo: string | null;
  state: TaskState;
}

export const ownersOwn = ({ projects }: Organization): Project[] =>
  projects.filter(({ modeFrom }) => modeFrom === 'own');

/** The first four with their mode, `as` where given, then how many more. */
export const namesOf = (projects: readonly Project[], as?: WorkMode): string => {
  const names = projects
    .slice(0, 4)
    .map(({ repo, mode }) => `${shortRepoOf(repo)} (${text('ui.work-mode', { mode: as ?? mode })})`)
    .join(', ');
  return projects.length > 4 ? text('ui.projects.and-more', { names, count: projects.length - 4 }) : names;
};

/** The modes from the least work to the most. */
export const ORDER = WorkMode.options;

// Going down, the projects that stay above the organization come with the step that brings them along.
const moreOf = (owner: string, mode: WorkMode, above: readonly Project[]): ModeChange['more'] => {
  const [first] = above;
  if (first === undefined) return undefined;
  return {
    label: text('ui.projects.bring', {
      count: above.length,
      name: shortRepoOf(first.repo),
      mode: text('ui.work-mode', { mode }),
    }),
    change: { owner, workMode: mode, follow: above.map(({ repo }) => repo) },
    words: text('ui.projects.brought', { count: above.length, names: namesOf(above, mode), owner }),
  };
};

/** What a change of an organization's mode says. */
export const organizationMade = (organization: Organization, mode: WorkMode, before: Change | null): ModeChange => {
  const { owner } = organization;
  const keepers = ownersOwn(organization);
  const above = keepers.filter((project) => ORDER.indexOf(project.mode) > ORDER.indexOf(mode));
  const words = [
    text('ui.work-mode.organization', { owner, mode, count: organization.projects.length - keepers.length }),
    `${text('ui.work-mode.does', { mode })}.`,
    ...(keepers.length > 0 ? [text('ui.projects.keep', { count: keepers.length, names: namesOf(keepers) })] : []),
  ].join(' ');
  const more = moreOf(owner, mode, above);
  return { name: text('ui.work-mode.name', { repo: owner }), words, before, ...(more !== undefined && { more }) };
};
