import {
  OwnerStepsResult,
  ProjectStates,
  PullList,
  RunListResult,
  StartQueueResult,
  TaskRecords,
  WatchedRepos,
  WatcherOverviewResult,
  WatcherRunsResult,
} from '@cedarloom/core';
import { githubPages } from '../src/fixtures/pages.ts';
import { ANSWERS } from './showcase-data.ts';
import { APP, CLI, FIELD, minutesBefore, STORIES, type Story, taskOf, tasks, TIDE } from './showcase-tasks.ts';
import { overview, pull, queue, todo, watcherRuns } from './showcase-watcher.ts';

// The showcase's team grown to many agents: its own week stays, and invented work of the same shapes comes beside it.

const NEW_REPOS = [
  'buoy-firmware',
  'chart-tiles',
  'dive-planner',
  'gull-camera',
  'harbor-signs',
  'ice-report',
  'kelp-mapper',
  'lantern-ui',
  'mooring-desk',
  'otter-docs',
  'pier-lights',
  'reef-survey',
  'sand-atlas',
  'tern-mailer',
  'vessel-log',
  'wave-lab',
].map((name) => `larkspur-studio/${name}`);
const VERBS =
  'Show,Sort,Export,Cache,Rename,Validate,Group,Archive,Print,Share,Hide,Count,Merge,Import,Filter,Translate,Retry,Preview,Document,Restore'.split(
    ',',
  );
const THINGS =
  'station list,tide chart,photo upload,survey form,weekly report,map layer,login page,sync queue,error page,date picker,sensor feed,user profile,audit trail,search index,mail digest,price table,offline mode,color legend,unit switch,backup job'.split(
    ',',
  );
// 400 different titles.
const titleOf = (index: number): string =>
  `${VERBS[index % 20] ?? ''} the ${THINGS[(index + Math.floor(index / 20)) % 20] ?? ''}`;

const QUESTION = {
  id: 'IC_showcase',
  options: [
    { letter: 'A', label: 'Yes, in this pull request', recommended: true },
    { letter: 'B', label: 'No, in one of its own' },
  ],
};

/** The running task that has made no progress for longest: its worker started 14 hours ago. */
export const STUCK = `${CLI}#200`;

// Invented work: its repository, its title and a number no other work has.
interface Item {
  index: number;
  repo: string;
  number: number;
  title: string;
}
interface Work {
  agents: number;
  repos: string[];
  running: Item[];
  pulls: Item[];
  ready: Item[];
  finished: Item[];
}

const workOf = (agents: number): Work => {
  const repos = [FIELD, TIDE, APP, CLI, ...NEW_REPOS.slice(0, Math.ceil(agents / 6) - 1)];
  const items = (count: number, first: number): Item[] =>
    Array.from({ length: count }, (_, index) => ({
      index,
      repo: repos[(index + 3) % repos.length] ?? CLI,
      number: 200 + first + index,
      title: titleOf(first + index),
    }));
  const half = Math.floor(agents / 2);
  return {
    agents,
    repos,
    running: items(agents - overview.inProgress.length, 0),
    pulls: items(half, 100),
    ready: items(half, 150),
    finished: items(2 * agents, 200),
  };
};

// The items started within the last ten hours, and the first, STUCK, put nothing out for 47 minutes.
const startOf = (index: number): string => minutesBefore(index === 0 ? 224 : 10 + ((index * 37) % 600));

// One pull request in ten waits for the owner; of the others, a third is red and the rest waits for its checks.
const questionOf = ({ index, title }: Item): string | null =>
  index % 10 === 4 ? `question: ${title.toLowerCase()} first?` : null;
const pullsOf = ({ pulls }: Work) => [
  ...overview.pullRequests,
  ...pulls.map((item) => {
    const { index, repo, number, title } = item;
    const needsOwner = questionOf(item);
    const waits = needsOwner === null ? {} : { checks: 'success', watcher: null, needsOwner };
    const shape = overview.pullRequests[index % 3 === 0 ? 1 : 2];
    return Object.assign({}, shape, { repo, number, title, url: pull(repo, number) }, waits);
  }),
];

const jobOf = ({ index, repo, number, title }: Item) =>
  Object.assign({}, overview.inProgress[0], {
    repo,
    numbers: [number],
    titles: [title],
    started: startOf(index),
    lastOutput: minutesBefore(index === 0 ? 47 : 2),
    job: `build-${repo.replace('/', '-')}-${number}`,
    metrics: { tokens: { used: index === 0 ? 1_960_000 : 100_000 + ((index * 170_000) % 1_700_000), cap: 2_000_000 } },
  });

const overviewOf = (work: Work) => {
  const { agents, running, ready } = work;
  const pullRequests = pullsOf(work);
  return WatcherOverviewResult.parse({
    ...overview,
    health: { ...overview.health, maxWorkers: agents },
    limits: [
      { name: 'host', workers: agents, open: pullRequests.length, starting: 0, maxOpenPullRequests: 2 * agents },
      ...overview.limits.slice(1),
    ],
    inProgress: [...overview.inProgress, ...running.map(jobOf)],
    pullRequests,
    ready: [
      ...overview.ready,
      ...ready.map(({ repo, number, title }) => ({
        repo,
        issues: [Object.assign({}, overview.ready[0]?.issues[1], { number, title })],
      })),
    ],
  });
};

const journalOf = ({ running }: Work) =>
  RunListResult.parse({
    runs: [
      ...RunListResult.parse(ANSWERS['GET /api/journal']).runs,
      ...running.map(({ repo, number }) => ({
        runId: `run-${number}`,
        repo,
        tracker: null,
        issue: number,
        pr: null,
        risk: 'medium',
        step: 'build',
        gates: {},
      })),
    ],
    findings: [],
  });

// The task of `item` in the shape of a story of the showcase.
const taskFrom = (shape: Story | undefined, { repo, number, title }: Item, start: string) => {
  if (shape === undefined) throw new Error('the showcase has no such story');
  const pr = shape.pr === null ? null : number + 1000;
  return taskOf({ ...shape, repo, issue: number, pr, title, start });
};

const tasksOf = ({ running, finished }: Work) => {
  const done = STORIES.filter(({ outcome }) => outcome !== null);
  const atWork = STORIES.find(({ build }) => build === null);
  return {
    tasks: TaskRecords.parse([
      ...tasks,
      ...running.map((item) => taskFrom(atWork, item, startOf(item.index))),
      // Over the last twelve days.
      ...finished.map((item) => {
        const start = minutesBefore(24 * 60 * (1 + (item.index % 12)) + ((item.index * 53) % 900));
        return taskFrom(done[item.index % done.length], item, start);
      }),
    ]),
  };
};

const queueOf = ({ ready }: Work) =>
  StartQueueResult.parse({
    ...queue,
    starts: [
      ...queue.starts,
      ...ready.map(({ repo, number, title }) =>
        Object.assign({}, queue.starts[0], { repo, number, issue: `${repo}#${number}`, title }),
      ),
    ],
    queue: [...queue.queue, ...ready.map(({ repo, number }) => `${repo}#${number}`)],
  });

const stepsOf = ({ pulls }: Work) =>
  OwnerStepsResult.parse({
    ...todo,
    steps: [
      ...todo.steps,
      ...pulls.flatMap((item) => {
        const { repo, number } = item;
        const reason = questionOf(item);
        const step = { kind: 'needs-human', target: `${repo}#${number}`, page: pull(repo, number) };
        return reason === null ? [] : [{ ...step, reason, question: QUESTION }];
      }),
    ],
  });

// The pull request list, whose findings the schema of the command leaves out.
const pullListOf = (work: Work) => ({
  ...PullList.parse({
    pullRequests: pullsOf(work).map((one, index) =>
      Object.assign({}, one, { createdAt: minutesBefore(60 + index * 45), cap: null, workers: [] }),
    ),
    needsHuman: [],
    reads: [],
  }),
  findings: [],
});

const projectsOf = ({ repos }: Work) => {
  const { projects } = ProjectStates.parse(ANSWERS['GET /api/projects']);
  return ProjectStates.parse({
    reads: [],
    projects: repos.map((repo, index) => Object.assign({}, projects[index % projects.length], { repo })),
    findings: [],
  });
};

/** The answers of ANSWERS that change with `agents` agents at work, 10 to 100, by method and path. */
export const manyAgents = (agents: number): Record<string, unknown> => {
  const work = workOf(agents);
  return {
    'GET /api/overview': overviewOf(work),
    'GET /api/journal': journalOf(work),
    'GET /api/tasks': tasksOf(work),
    'GET /api/pulls': pullListOf(work),
    'GET /api/queue': queueOf(work),
    'GET /api/todo': stepsOf(work),
    'GET /api/watcher/runs': WatcherRunsResult.parse({
      ...watcherRuns,
      waiting: queue.starts.length + work.ready.length,
      scopes: [{ name: 'host', workers: agents }],
    }),
    'GET /api/watcher/repos': WatchedRepos.parse({
      pages: githubPages(...work.repos),
      repos: work.repos.map((repo) => ({
        repo,
        workMode: 'active',
        modeFrom: 'own',
        wouldStart: null,
        clone: `/home/owner/src/${repo.split('/')[1]}`,
      })),
      owners: [],
      findings: [],
    }),
    'GET /api/projects': projectsOf(work),
  };
};
