import './projects.css';
import { ChevronDown } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { CellPane } from './cell-pane.tsx';
import { type ProjectMatrixData, projectMatrix, partialMatrix } from './project-matrix.ts';
import { useProjectReads } from './project-read.ts';
import { TASK_STATES } from './factory-map.ts';
import { WithFindings } from './findings.tsx';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { AddProject, RemoveProject, Removals, useRemovals } from './project-changes.tsx';
import { type Answered, dataOf, FailedAnswer, Pending, type Renewed, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { leadToSteps } from './no-project.tsx';
import { useReadOnly } from './client-context.ts';
import type { components } from './openapi.d.ts';
import { useClosedOwners } from './owner-list.tsx';
import {
  busy,
  ORDER,
  type Organization,
  organizationMade,
  organizationsOf,
  type Picked,
  type Project,
  tasksOf,
} from './projects-model.ts';
import { Question } from './projects-question.tsx';
import { Head, OrganizationRow, ProjectRow, type Send } from './projects-rows.tsx';
import { Scoped } from './repo-scope.tsx';
import { useAgentStop } from './stop-agent.tsx';
import { useRecentTasks } from './task-reads.ts';
import { type WatchedRepos, watchesNone } from './watched-repos.ts';
import { useNow } from './when.tsx';
import { useWorkModes } from './work-mode.tsx';

/** An organization with those of its projects the filter keeps. */
interface Section {
  organization: Organization;
  projects: readonly Project[];
}

// The line the quiet projects of an organization are folded into.
const Tucked = ({
  rest,
  top,
  open,
  toggle,
}: {
  rest: readonly Project[];
  top: number;
  open: boolean;
  toggle: () => void;
}): ReactNode => (
  <tr role="row" className="projects-tucked">
    <td role="cell" colSpan={TASK_STATES.length + 3}>
      <button type="button" className="projects-fold" aria-expanded={open} onClick={toggle}>
        <ChevronDown size={14} aria-hidden />
        {text('ui.projects.tucked', { more: String(top > 0), count: rest.length, woke: rest.filter(busy).length })}
      </button>
    </td>
  </tr>
);

// Which projects show as rows and which are folded away. A single project needs no row for its organization.
const partsOf = ({ organization, projects }: Section, tucked: ReadonlySet<string>) => {
  const lone = organization.projects.length === 1;
  return {
    lone,
    top: lone ? projects : projects.filter(({ repo }) => !tucked.has(repo)),
    rest: lone ? [] : projects.filter(({ repo }) => tucked.has(repo)),
  };
};

// The picked number of the organization's own row.
const ofOrganization = (picked: Picked | null, owner: string): Picked['state'] | null =>
  picked?.owner === owner && picked.repo === null ? picked.state : null;

// The rows of `projects`, each with its picked number.
const ProjectRows = ({
  projects,
  organization,
  send,
  picked,
  pick,
}: {
  projects: readonly Project[];
  organization: Organization;
  send: Send;
  picked: Picked | null;
  pick: (next: Picked) => void;
}): ReactNode =>
  projects.map((project) => (
    <ProjectRow
      key={project.repo}
      project={project}
      organization={organization}
      lone={organization.projects.length === 1}
      send={send}
      picked={picked?.repo === project.repo ? picked.state : null}
      pick={(state) => pick({ owner: organization.owner, repo: project.repo, state })}
    />
  ));

// The rows of one organization: its own, its projects, and the quiet ones folded into one line below.
const Rows = ({
  section,
  tucked,
  open: opened,
  toggle,
  send,
  setOrganization,
  picked,
  pick,
}: {
  section: Section;
  tucked: ReadonlySet<string>;
  open: boolean;
  toggle: () => void;
  send: Send;
  setOrganization: (mode: Parameters<typeof organizationMade>[1]) => void;
  picked: Picked | null;
  pick: (next: Picked) => void;
}): ReactNode => {
  const [more, setMore] = useState(false);
  const { organization, projects } = section;
  const { owner } = organization;
  const { lone, top, rest } = partsOf(section, tucked);
  const open = lone || opened;
  const rows = { organization, send, picked, pick };
  return (
    <tbody role="rowgroup">
      {!lone && (
        <OrganizationRow
          organization={organization}
          shown={projects}
          open={open}
          toggle={toggle}
          setMode={setOrganization}
          picked={ofOrganization(picked, owner)}
          pick={(state) => pick({ owner, repo: null, state })}
        />
      )}
      {open && <ProjectRows {...rows} projects={top} />}
      {open && rest.length > 0 && <Tucked rest={rest} top={top.length} open={more} toggle={() => setMore(!more)} />}
      {open && more && <ProjectRows {...rows} projects={rest} />}
    </tbody>
  );
};

const Headings = ({ projects }: { projects: readonly Project[] | null }): ReactNode => (
  <thead role="rowgroup">
    <tr role="row">
      <th role="columnheader" scope="col">
        {text('ui.column', { column: 'repo' })}
      </th>
      <th role="columnheader" scope="col">
        {text('ui.column', { column: 'state' })}
      </th>
      {TASK_STATES.map((state) => (
        <Head key={state} state={state} projects={projects} />
      ))}
      <th role="columnheader" scope="col">
        {text('ui.column', { column: 'work_mode' })}
      </th>
    </tr>
  </thead>
);

// What each work mode does, which the switches point to.
const Key = (): ReactNode => (
  <section className="projects-key" aria-labelledby="projects-key">
    <h2 id="projects-key">{text('ui.projects.key')}</h2>
    <dl>
      {ORDER.map((mode) => (
        <div key={mode}>
          <dt>{text('ui.work-mode', { mode })}</dt>
          <dd id={`projects-mode-${mode}`}>{text('ui.work-mode.does', { mode })}</dd>
        </div>
      ))}
    </dl>
    <p>{text('ui.projects.follows')}</p>
  </section>
);

// The tasks of the picked number in the side column.
const Pane = ({
  client,
  picked: { owner, repo, state },
  projects,
  close,
}: {
  client: Api;
  picked: Picked;
  projects: readonly Project[];
  close: () => void;
}): ReactNode => {
  const stop = useAgentStop(client);
  const own = projects.filter((one) =>
    repo === null ? ownerOf(one.repo).toLowerCase() === owner.toLowerCase() : one.repo === repo,
  );
  const name = repo === null ? owner : shortRepoOf(repo);
  return (
    <>
      <CellPane
        title={`${name}: ${text('ui.column', { column: state })}`}
        tasks={tasksOf(own, state) ?? []}
        named={repo === null}
        client={client}
        stop={stop}
        close={close}
      />
      {stop.dialog}
    </>
  );
};

// A change of an organization's mode: to Active it asks first, where a project follows.
const useOrganizationModes = (send: Send) => {
  const [asked, setAsked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const apply = (organization: Organization, mode: Parameters<typeof organizationMade>[1]): void =>
    send({ owner: organization.owner, workMode: mode }, (before) => organizationMade(organization, mode, before));
  const set = (organization: Organization, mode: Parameters<typeof organizationMade>[1]): void => {
    if (mode === organization.mode) return;
    if (mode === 'active' && organization.projects.some(({ modeFrom }) => modeFrom !== 'own')) {
      setAsked(organization.owner);
      setOpen(true);
    } else apply(organization, mode);
  };
  return { asked, open, set, apply, close: () => setOpen(false) };
};

// The sections the filter keeps something of.
const sectionsOf = (organizations: readonly Organization[], keep: (ref: string) => boolean): Section[] =>
  organizations.flatMap((organization) => {
    const projects = organization.projects.filter(({ repo }) => keep(repo));
    return projects.length === 0 ? [] : [{ organization, projects }];
  });

// The names of the projects without a problem or a task as the page opens: they are folded away, and stay where they are.
const useTucked = (organizations: readonly Organization[]): ReadonlySet<string> =>
  useState(
    () => new Set(organizations.flatMap((one) => one.projects.filter((p) => !busy(p)).map(({ repo }) => repo))),
  )[0];

// The table of every organization, which keeps the ones folded by hand.
const TableAndPane = ({
  sections,
  tucked,
  send,
  modes,
  picked,
  pick,
}: {
  sections: readonly Section[];
  tucked: ReadonlySet<string>;
  send: Send;
  modes: ReturnType<typeof useOrganizationModes>;
  picked: Picked | null;
  pick: (next: Picked) => void;
}): ReactNode => {
  const { closed, toggle } = useClosedOwners();
  return (
    <div className="projects-layout">
      <table role="table" className="projects" aria-label={text('ui.projects.table')}>
        {/* With one organization its own row holds the totals. */}
        <Headings projects={sections.length > 1 ? sections.flatMap(({ projects }) => projects) : null} />
        {sections.map((section) => (
          <Rows
            key={section.organization.owner}
            section={section}
            tucked={tucked}
            open={!closed.has(section.organization.owner)}
            toggle={() => toggle(section.organization.owner)}
            send={send}
            setOrganization={(mode) => modes.set(section.organization, mode)}
            picked={picked}
            pick={pick}
          />
        ))}
      </table>
    </div>
  );
};

const Table = ({
  client,
  organizations,
  keep,
  send,
}: {
  client: Api;
  organizations: readonly Organization[];
  keep: (ref: string) => boolean;
  send: Send;
}): ReactNode => {
  const tucked = useTucked(organizations);
  const [picked, setPicked] = useState<Picked | null>(null);
  const modes = useOrganizationModes(send);
  const shown = sectionsOf(organizations, keep);
  const all = shown.flatMap(({ projects }) => projects);
  return (
    <>
      <TableAndPane sections={shown} tucked={tucked} send={send} modes={modes} picked={picked} pick={setPicked} />
      <Key />
      {picked !== null && (
        <Pane
          key={`${picked.owner} ${picked.repo ?? ''} ${picked.state}`}
          client={client}
          picked={picked}
          projects={all}
          close={() => setPicked(null)}
        />
      )}
      <Question
        client={client}
        organization={organizations.find(({ owner }) => owner === modes.asked)}
        open={modes.open}
        close={modes.close}
        confirm={(organization) => {
          modes.apply(organization, 'active');
          modes.close();
        }}
      />
    </>
  );
};

// The watch list's answer with the age of the oldest answer the table shows; one whose newer read failed goes first.
const withOldest = <T,>(watched: Answered<T>, read: readonly Renewed<unknown>[]): Answered<T> => {
  if (watched === null || watched === 'unreachable') return watched;
  const kept = [watched, ...read.map(({ answered }) => answered)]
    .flatMap((one) => (one === null || one === 'unreachable' || one.kept === null ? [] : [one.kept]))
    .toSorted((a, b) => Number(b.failure !== null) - Number(a.failure !== null) || a.at - b.at);
  return { ...watched, kept: kept[0] ?? null };
};

type MatrixRead = Omit<Parameters<typeof projectMatrix>[1], 'queue'> & {
  queue: components['schemas']['StartQueue'] | null;
};

// The projects' tasks, null until the overview and the start order are read.
const matrixOf = (
  overview: components['schemas']['WatcherOverview'] | null,
  partial: boolean,
  { queue, ...options }: MatrixRead,
): ProjectMatrixData | null => {
  if (overview === null || queue === null) return null;
  return (partial ? partialMatrix : projectMatrix)(overview, { ...options, queue });
};

const findingsOf = (...read: ({ findings: components['schemas']['WatcherOverview']['findings'] } | null)[]) =>
  read.flatMap((one) => one?.findings ?? []);

// Each missing or archived project, once, with the command that stops watching it, in place of a row.
const Problems = ({
  repos,
}: {
  repos: readonly components['schemas']['WatchedRepos']['repos'][number][];
}): ReactNode => {
  const readOnly = useReadOnly();
  return (
    repos.length > 0 && (
      <ul className="projects-problems">
        {repos.map(({ repo, problem = 'missing' }) => (
          <li key={repo}>
            {text('ui.projects.problem', { problem, repo })}{' '}
            {readOnly ? <code>{`cedarloom watch remove ${repo}`}</code> : <RemoveProject repo={repo} />}
          </li>
        ))}
      </ul>
    )
  );
};

// The reads the projects are built from, and their tasks once the overview and the start order are read.
const useProjects = (client: Api, watched: WatchedRepos) => {
  const { overviewRead, queueRead, journal, stuckMinutes, links } = useProjectReads(client);
  const states = useAnswer(['projects'], () => client.GET('/api/projects'));
  const pulls = useAnswer(['pulls'], () => client.GET('/api/pulls'));
  const tasks = dataOf(useRecentTasks(client).answered)?.tasks ?? null;
  const now = useNow();
  const overview = dataOf(overviewRead.answered);
  const queue = dataOf(queueRead.answered);
  const read: Renewed<unknown>[] = [overviewRead, queueRead, states, pulls];
  const matrix = matrixOf(overview, overviewRead.partial, {
    queue,
    tasks,
    journal,
    stuckMinutes,
    now,
    links,
    projects: (dataOf(watched.answered)?.repos ?? [])
      .filter(({ problem }) => problem === undefined)
      .map(({ repo }) => repo),
    pulls: dataOf(pulls.answered)?.pullRequests ?? [],
  });
  const projects = dataOf(states.answered);
  return { read, matrix, states: projects, findings: findingsOf(overview, projects) };
};

/**
 * Every watched project once, under its organization: its state, its tasks by state, listed in the side column, and the
 * switch of its work mode; an organization's switch moves the projects without a setting of their own. A read that fails
 * says so below.
 */
export const Projects = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <Removals client={client}>
    <ProjectList client={client} watched={watched} />
  </Removals>
);

// The steps to a first project, and the way to add one while the command answers that none is watched.
const Led = ({ client, watched, lead }: { client: Api; watched: WatchedRepos; lead: ReactNode }): ReactNode => (
  <>
    {watchesNone(watched) && <AddProject client={client} />}
    {lead}
  </>
);

// The page's work modes, with one line and one Undo: those of the last change, a mode or a removal.
const useLastLine = (client: Api): { send: Send; said: ReactNode } => {
  const { send, said } = useWorkModes(client);
  const removals = useRemovals();
  return {
    send: (...change) => {
      removals?.clear();
      send(...change);
    },
    said: removals?.says !== true && said,
  };
};

const ProjectList = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const { read, matrix, states, findings } = useProjects(client, watched);
  const { send, said } = useLastLine(client);
  // With no project or command, no other read matters: without a login, the pull requests' fails.
  const lead = leadToSteps(watched);
  if (lead !== null) return <Led client={client} watched={watched} lead={lead} />;
  // The table waits for every read, so no state changes and no project folds under the reader.
  if (read.some(({ answered }) => answered === null)) return <Pending reads="repos" />;
  return (
    <>
      {said}
      <AddProject client={client} />
      <Shown {...watched} answered={withOldest(watched.answered, read)} reads="repos">
        {(list) => {
          const gone = list.repos.filter(({ problem }) => problem !== undefined);
          const usable = { ...list, repos: list.repos.filter(({ problem }) => problem === undefined) };
          // What another read says of one of them is said by its line already.
          const names = new Set(gone.map(({ repo }) => repo));
          const others = findings.filter(
            (one) =>
              !JSON.stringify(one)
                .split(/[^\w./-]+/)
                .some((word) => names.has(word)),
          );
          return (
            <>
              <Problems repos={gone} />
              <WithFindings findings={others}>
                <Scoped refs={usable.repos.map(({ repo }) => repo)}>
                  {(keep) => (
                    <Table
                      client={client}
                      organizations={organizationsOf(usable, matrix, states)}
                      keep={keep}
                      send={send}
                    />
                  )}
                </Scoped>
              </WithFindings>
            </>
          );
        }}
      </Shown>
      {read.map(({ answered, again }, index) => (
        <FailedAnswer key={String(index)} answered={answered} again={again} />
      ))}
    </>
  );
};
